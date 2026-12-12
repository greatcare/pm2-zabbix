'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../monitor.js'), 'utf8');

function run(argv = [], env = {}, agent2Exists = true, classicExists = false) {
  let senderOptions, output = '', trackerLoaded = false;
  const exits = [];
  const modules = {
    'fs': { existsSync: p => p.endsWith('zabbix_agentd.conf') ? classicExists : agent2Exists },
    'os': { hostname: () => 'test-host' },
    'minimist': require('minimist'),
    'bunyan': { createLogger: () => ({ warn() {}, error() {} }) },
    'zabbix-sender': function(options) { senderOptions = options; },
    './lib/PM2Tracker': function() {},
    './lib/ZabbixDataProvider': function() {
      this.getDiscoveryData = () => ({ data: [{ '{#PROCESS_ID}': 'api-4' }] });
    },
    './lib/PM2ZabbixMonitor': function() {
      this.start = () => ({ done: success => success() });
    }
  };
  try { vm.runInNewContext(source, {
    require(id) {
      if (id === './lib/PM2Tracker') trackerLoaded = true;
      if (!(id in modules)) throw new Error('Unexpected dependency: ' + id);
      return modules[id];
    },
    console: { log() {} },
    process: {
      argv: ['node', 'monitor.js', ...argv], env,
      stdout: { write: text => { output += text; } }, stderr: {},
      exit: code => { exits.push(code); throw { exited: code }; }
    }
  }); } catch (error) {
    if (!Object.hasOwn(error, 'exited')) throw error;
  }
  return { senderOptions, output, trackerLoaded, exits };
}

// process.exit is intercepted so the VM cannot exit the test runner. For these
// option tests --monitor returns after synchronous start without scheduling.
test('CLI config overrides environment and passes the existing hostname option', () => {
  const result = run(['--monitor', '--config', '/tmp/agent 2.conf', '--hostname', 'actual-host', '--server', 'proxy.example'], {
    ZABBIX_CONFIG: '/wrong.conf'
  });
  assert.equal(result.senderOptions.config, '/tmp/agent 2.conf');
  assert.equal(result.senderOptions.hostname, 'actual-host');
  assert.equal(result.senderOptions.server, 'proxy.example');
});

test('Agent 2 defaults, legacy fallback and environment overrides', () => {
  let result = run(['--monitor']);
  assert.equal(result.senderOptions.config, '/etc/zabbix/zabbix_agent2.conf');
  assert.equal(result.senderOptions.hostname, 'test-host', 'retain the existing system hostname default');
  result = run(['--monitor'], {}, false);
  assert.equal(result.senderOptions.config, '/etc/zabbix/zabbix_agentd.conf');
  result = run(['--monitor'], {}, true, true);
  assert.equal(result.senderOptions.config, '/etc/zabbix/zabbix_agentd.conf', 'retain the classic default when both configurations exist');
  result = run(['--monitor'], { ZABBIX_CONFIG: '/sender.conf' });
  assert.equal(result.senderOptions.config, '/sender.conf');
  assert.equal(result.senderOptions.hostname, 'test-host');
});

test('help exits before constructing a PM2 client', () => {
  const result = run(['--help']);
  assert.deepEqual(result.exits, [0]);
  assert.equal(result.trackerLoaded, false);
});

test('discovery prints valid JSON and exits successfully', () => {
  const result = run(['--discover']);
  assert.deepEqual(JSON.parse(result.output), { data: [{ '{#PROCESS_ID}': 'api-4' }] });
  assert.deepEqual(result.exits, [0]);
});
