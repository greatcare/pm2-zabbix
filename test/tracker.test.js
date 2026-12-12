'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const isolatedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pm2-zabbix-client-'));
process.env.PM2_HOME = isolatedHome;
test.after(() => fs.rmSync(isolatedHome, { recursive: true, force: true }));
// Unit tests must not connect to or start a PM2 daemon. The separate integration
// suite exercises the real client and bus in an isolated PM2_HOME.
require.cache[require.resolve('pm2')] = {
  id: require.resolve('pm2'), filename: require.resolve('pm2'), loaded: true,
  exports: Object.fromEntries(['connect', 'launchBus', 'list', 'disconnect'].map(name =>
    [name, function(callback) { callback(null, []); }]))
};
const PM2Tracker = require('../lib/PM2Tracker');

test('absolute PM2_HOME is used once and daemon sampling retains .done()', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pm2-zabbix-unit-'));
  const oldHome = process.env.PM2_HOME;
  const oldPidFile = process.env.PM2_PID_FILE_PATH;
  process.env.PM2_HOME = home;
  delete process.env.PM2_PID_FILE_PATH;
  t.after(() => {
    if (oldHome === undefined) delete process.env.PM2_HOME;
    else process.env.PM2_HOME = oldHome;
    if (oldPidFile === undefined) delete process.env.PM2_PID_FILE_PATH;
    else process.env.PM2_PID_FILE_PATH = oldPidFile;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const tracker = new PM2Tracker();
  fs.writeFileSync(path.join(home, 'pm2.pid'), String(process.pid));
  const sample = tracker.getPM2State();
  assert.equal(typeof sample.done, 'function');
  const state = await sample;
  assert.equal(state.status, 'online');
  assert.equal(state.pid, process.pid);
  assert.ok(state.resources.memory > 0);
  assert.equal(Object.hasOwn(globalThis, 'PM2PID'), false);

  fs.unlinkSync(path.join(home, 'pm2.pid'));
  const offline = await tracker.getPM2State();
  assert.equal(offline.status, 'offline');
  assert.equal(offline.pid, 0);
  assert.deepEqual(offline.resources, { cpu: 0, memory: 0 });

  fs.writeFileSync(path.join(home, 'custom.pid'), String(process.pid));
  process.env.PM2_PID_FILE_PATH = path.join(home, 'custom.pid');
  assert.equal((await tracker.getPM2State()).pid, process.pid);

  fs.writeFileSync(path.join(home, 'custom.pid'), '2147483647');
  assert.equal((await tracker.getPM2State()).status, 'offline');

  fs.writeFileSync(path.join(home, 'custom.pid'), 'not-a-pid');
  await assert.rejects(tracker.getPM2State(), /Invalid PM2 PID/);

  // With no deployment override, use this account's real home, not /home/USER.
  const accountHome = path.join(home, 'account-home');
  fs.mkdirSync(path.join(accountHome, '.pm2'), { recursive: true });
  fs.writeFileSync(path.join(accountHome, '.pm2', 'pm2.pid'), String(process.pid));
  t.mock.method(os, 'homedir', () => accountHome);
  delete process.env.PM2_HOME;
  delete process.env.PM2_PID_FILE_PATH;
  assert.equal((await tracker.getPM2State()).pid, process.pid);
});

test('cluster processes with the same name retain distinct discovery IDs', () => {
  const entries = [0, 4].map(pm_id => ({
    name: 'api', pm_id,
    pm2_env: { status: 'online', restart_time: 2 },
    monit: { cpu: 0.5, memory: 1024 }
  }));
  const processes = PM2Tracker.generateProcessMap(entries);
  assert.deepEqual(Object.keys(processes), ['api-0', 'api-4']);
  assert.equal(processes['api-4'].resources.cpu, 0.5);
});

test('PM2 bus events update and publish the status', () => {
  const tracker = new PM2Tracker();
  const changes = [];
  tracker.on('processStateChanged', e => changes.push(e));
  tracker._handleProcessEvent({ process: {
    name: 'workers', pm_id: 3, status: 'stopped', restart_time: 2
  } });
  tracker._handleProcessEvent({ process: {
    name: 'workers', pm_id: 3, status: 'online', restart_time: 3
  } });
  assert.deepEqual(changes.map(e => e.newState.status), ['stopped', 'online']);
  assert.equal(changes[1].processID, 'workers-3');
});
