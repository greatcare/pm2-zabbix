'use strict';

// Every PM2 command uses a new private PM2_HOME; no existing daemon is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

test('discovery and multiple real PM2 monitoring cycles on Node 24', { timeout: 70000 }, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm2-zbx-live-'));
  const root = path.resolve(__dirname, '../..');
  const pm2 = require.resolve('pm2/bin/pm2');
  const env = { ...process.env, PM2_HOME: path.join(temp, 'pm2'), LOG_LEVEL: 'warn' };
  const capture = path.join(temp, 'sent.ndjson');
  const sender = path.join(temp, 'sender');
  const config = path.join(temp, 'sender.conf');
  const preload = path.join(temp, 'sender-preload.js');
  const app = path.join(temp, 'app.js');
  fs.writeFileSync(config, 'Hostname=integration-host\nServerActive=127.0.0.1\n');
  // Substitute the sender only inside this disposable test process; no public
  // runtime option is needed for test fixture injection.
  const senderModule = require.resolve('zabbix-sender', { paths: [root] });
  fs.writeFileSync(preload, `
const OriginalSender = require(${JSON.stringify(senderModule)});
require.cache[${JSON.stringify(senderModule)}].exports = function(options) {
  return new OriginalSender({ ...options, bin: ${JSON.stringify(sender)} });
};
`);
  fs.writeFileSync(app, 'setInterval(() => {}, 1000);\n');
  fs.writeFileSync(sender, '#!' + process.execPath + '\n' + `
const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify({ args: process.argv.slice(2), input }) + '\\n');
  console.log('processed: 4; failed: 0; total: 4');
});
`, { mode: 0o755 });

  let monitor;
  t.after(() => {
    if (monitor) monitor.kill('SIGTERM');
    try { execFileSync(process.execPath, [pm2, 'kill'], { env, stdio: 'ignore', timeout: 10000 }); } catch {}
    fs.rmSync(temp, { recursive: true, force: true });
  });
  execFileSync(process.execPath, [pm2, 'start', app, '--name', 'api', '-i', '2'], { env, stdio: 'pipe', timeout: 20000 });
  const discovery = spawn(process.execPath, [path.join(root, 'monitor.js'), '--discover'], { env });
  let output = '', errors = '';
  discovery.stdout.on('data', c => { output += c; });
  discovery.stderr.on('data', c => { errors += c; });
  const discoveryCode = await new Promise(resolve => discovery.on('close', resolve));
  assert.equal(discoveryCode, 0, errors);
  assert.equal(errors, '', 'discovery must be clean without suppressing warnings');
  const data = JSON.parse(output).data;
  assert.equal(data.length, 2);
  assert.notEqual(data[0]['{#PROCESS_ID}'], data[1]['{#PROCESS_ID}']);

  const args = ['--require', preload, path.join(root, 'monitor.js'), '--monitor', '--hostname', 'integration-host', '--config', config];
  monitor = spawn(process.execPath, args, { env });
  let logs = '';
  monitor.stdout.on('data', c => { logs += c; });
  monitor.stderr.on('data', c => { logs += c; });
  let exit;
  monitor.on('exit', code => { exit = code; });
  // Two 15-second cycles catch both the native Promise regression and PID path bug.
  await new Promise(resolve => setTimeout(resolve, 33000));
  assert.equal(exit, undefined, logs);
  assert.equal(logs, '', 'no runtime errors or warnings expected');
  const sent = fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(sent.filter(x => x.input.includes(' pm2.pid ')).length >= 2);
  assert.ok(sent.filter(x => x.input.includes('pm2.processes[')).length >= 2);
  for (const batch of sent) assert.deepEqual(batch.args, ['--config', config, '--input-file', '-']);
  const daemon = sent.find(x => x.input.includes(' pm2.pid ')).input;
  assert.match(daemon, /integration-host pm2.status online/);
  assert.match(daemon, /integration-host pm2.memory [1-9][0-9]*/);
  assert.doesNotMatch(daemon, /undefined|NaN/);
});
