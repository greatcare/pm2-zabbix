'use strict';

const test = require('node:test');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

test('template fixes names/units and preserves the existing monitoring policy', () => {
  execFileSync('python3', ['-c', String.raw`
import re
import uuid
import xml.etree.ElementTree as ET
root = ET.parse('install/zabbix-server/pm2-zabbix.template.xml').getroot()
assert root.findtext('version') == '7.4'
t = root.find('templates/template')
assert t.findtext('template') == 'Template App PM2'
daemon = {i.findtext('key'): i for i in t.findall('items/item')}
assert set(daemon) == {'pm2.cpu','pm2.memory','pm2.pid','pm2.status'}
rule = t.find('discovery_rules/discovery_rule')
assert rule.findtext('key') == 'pm2.processes'
assert rule.findtext('type') == 'ZABBIX_ACTIVE'
prototypes = {i.findtext('key'): i for i in rule.findall('item_prototypes/item_prototype')}
assert set(prototypes) == {'pm2.processes[{#PROCESS_ID},'+m+']' for m in ['cpu','memory','restarts','status']}
for key,item in {**daemon,**prototypes}.items():
    assert item.findtext('type') == 'TRAP'
    name = item.findtext('name')
    assert '$1' not in name
    if key in prototypes: assert '{#PROCESS_ID}' in name
    if key.endswith('.cpu') or key.endswith(',cpu]'): assert item.findtext('units') == '%'
    if key.endswith('.memory') or key.endswith(',memory]'):
        assert item.findtext('units') == 'B'
        assert item.findtext('value_type') == ('UNSIGNED' if key == 'pm2.memory' else 'FLOAT')
uuids = [u.text for u in root.iter('uuid')]
assert len(uuids) == len(set(uuids))
assert all(re.fullmatch('[0-9a-f]{32}',u) for u in uuids)
assert all(uuid.UUID(hex=u).version == 4 and uuid.UUID(hex=u).variant == uuid.RFC_4122 for u in uuids), 'Zabbix requires UUIDv4 identifiers'
expressions = [e.text for e in root.iter('expression')]
assert not any(e.startswith('nodata(') for e in expressions)
assert 'last(/Template App PM2/pm2.status)="offline"' in expressions
assert 'last(/Template App PM2/pm2.processes[{#PROCESS_ID},status])="stopped"' in expressions
assert all('.str(' not in e and '.avg(' not in e for e in expressions)
for key,item in {**daemon,**prototypes}.items():
    assert item.findtext('history') == '90d'
    assert item.findtext('trends') == ('0' if key.endswith('.status') or key.endswith(',status]') else '365d')
    if key.endswith('.status') or key.endswith(',status]'): assert item.findtext('value_type') == 'TEXT'
assert rule.findtext('lifetime') == '14d'
assert rule.findtext('enabled_lifetime_type') == 'DISABLE_NEVER'
assert not t.findall('macros/macro')
triggers = root.findall('triggers/trigger')
assert [x.findtext('name') for x in triggers] == ['PM2 Daemon PID changed', 'PM2 Daemon stopped']
assert [x.findtext('priority') for x in triggers] == ['WARNING', 'AVERAGE']
pt = rule.findall('trigger_prototypes/trigger_prototype')
assert len(pt) == 4
assert [x.findtext('priority') for x in pt] == ['HIGH','HIGH','AVERAGE','WARNING']
assert pt[0].findtext('expression').endswith('>80')
assert pt[1].findtext('expression').endswith('>1400000000')
assert not root.findall('.//dependencies')
`], { cwd: path.resolve(__dirname, '..'), stdio: 'pipe' });
});
