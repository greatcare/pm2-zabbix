'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('real dependencies emit clean discovery JSON with a simulated PM2 transport', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm2-zbx-discovery-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const preload = path.join(tmp, 'pm2-transport.js');
  // Only PM2's transport is replaced: fs, when, Bunyan, argument parsing and the
  // discovery collector are real. No application daemon is contacted or started.
  fs.writeFileSync(preload, `
const assert = require('node:assert/strict');
const bus = new (require('node:events').EventEmitter)();
const api = {
  connect(cb) { assert.equal(this, api); cb(null); },
  launchBus(cb) { assert.equal(this, api); cb(null, bus, {}); },
  list(cb) {
    assert.equal(this, api);
    cb(null, [{name:'application',pm_id:0,pm2_env:{status:'online',restart_time:0},monit:{cpu:0,memory:1024}}]);
  },
  disconnect(cb) { cb(null); }
};
const id = ${JSON.stringify(require.resolve('pm2'))};
require.cache[id] = {id,filename:id,loaded:true,exports:api};
`);
  const result = spawnSync(process.execPath,
    ['--require', preload, path.resolve(__dirname, '../monitor.js'), '--discover'],
    { encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '', 'warnings must not contaminate the agent response');
  assert.deepEqual(JSON.parse(result.stdout), {
    data: [{ '{#PROCESS_ID}': 'application-0', '{#PROCESS_NAME}': 'application' }]
  });
});
