import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInput, buildEnvelope, buildReport } from '../scripts/migrate-legacy.mjs';

const legacySnapshot = (over = {}) => ({
  entry_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  revision: 3,
  policy_revision: 2,
  bindings: {},
  control_mode: 'auto',
  devices: [
    { device_id: 'd1', name: '北區循環扇', fan_entity: 'fan.north', temperature_entity: 'sensor.nt', humidity_entity: 'sensor.nh' },
    { device_id: 'd2', name: '南區排氣扇', fan_entity: 'switch.south', temperature_entity: 'sensor.st', humidity_entity: 'sensor.sh' },
  ],
  policy: { temperature_on: 29, temperature_off: 25, humidity_on: 93.4, humidity_off: 81, duration_seconds: 120 },
  threshold_entities: {
    temperature_on: 'input_number.to', temperature_off: 'input_number.tf',
    humidity_on: 'input_number.ho', humidity_off: 'input_number.hf',
  },
  runtime: {
    'fan.north': { mode: 'auto', on: true },
    'switch.south': { mode: 'off', on: false },
  },
  ...over,
});

test('normalizeInput accepts single/array/wrapped shapes', () => {
  const one = normalizeInput(legacySnapshot());
  assert.equal(one.length, 1);
  assert.equal(one[0].name, 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'); // entry_id fallback

  const named = normalizeInput({ name: '自訂名稱', snapshot: legacySnapshot() });
  assert.equal(named[0].name, '自訂名稱');

  const many = normalizeInput([legacySnapshot(), { name: 'B', snapshot: legacySnapshot({ control_mode: 'manual' }) }]);
  assert.equal(many.length, 2);
  assert.equal(many[1].name, 'B');

  const wrapped = normalizeInput({ snapshots: [{ name: 'C', snapshot: legacySnapshot() }] });
  assert.equal(wrapped[0].name, 'C');

  assert.throws(() => normalizeInput('nope'), /輸入必須是/);
  assert.throws(() => normalizeInput({ snapshots: [{}] }), /缺少 snapshot/);
});

test('buildEnvelope: group + two rules per fan with legacy semantics', () => {
  const entries = normalizeInput(legacySnapshot());
  const { envelope, warnings } = buildEnvelope(entries);
  assert.deepEqual(warnings, []);
  assert.equal(envelope.format, 'uninus_greenhouse_rule_engine.rules');
  assert.equal(envelope.version, 1);
  assert.equal(envelope.groups.length, 1);

  const group = envelope.groups[0];
  assert.match(group.id, /^g_[0-9a-f]{10}$/);
  assert.equal(group.name, 'a1b2c3d4-e5f6-7890-abcd-ef1234567890');
  assert.equal(group.auto_master, true);
  assert.equal(group.rules.length, 4); // 2 devices × (on + off)

  const onRule = group.rules.find((r) => r.id === 'd_d1_on');
  const offRule = group.rules.find((r) => r.id === 'd_d1_off');
  assert.ok(onRule && offRule);
  // ON: any-group, strict gt, threshold targets
  assert.equal(onRule.conditions.logic, 'any');
  assert.equal(onRule.conditions.children.length, 2);
  assert.deepEqual(
    onRule.conditions.children.map((c) => [c.sensor, c.op, c.target.threshold_id]),
    [['sensor.nt', 'gt', 'temperature_on'], ['sensor.nh', 'gt', 'humidity_on']],
  );
  // OFF: all-group, non-strict le
  assert.equal(offRule.conditions.logic, 'all');
  assert.deepEqual(
    offRule.conditions.children.map((c) => [c.sensor, c.op, c.target.threshold_id]),
    [['sensor.nt', 'le', 'temperature_off'], ['sensor.nh', 'le', 'humidity_off']],
  );
  // duration carried; actions target the right domains (fan AND switch outputs)
  assert.equal(onRule.duration_seconds, 120);
  assert.equal(offRule.duration_seconds, 120);
  assert.deepEqual(onRule.actions, [{ kind: 'device_turn_on', target: 'fan.north' }]);
  assert.deepEqual(offRule.actions, [{ kind: 'device_turn_off', target: 'fan.north' }]);
  const southOn = group.rules.find((r) => r.id === 'd_d2_on');
  assert.deepEqual(southOn.actions, [{ kind: 'device_turn_on', target: 'switch.south' }]);
});

test('buildEnvelope: thresholds mirror legacy policy with helper-style bounds', () => {
  const { envelope } = buildEnvelope(normalizeInput(legacySnapshot()));
  assert.equal(envelope.thresholds.length, 4);
  const byId = Object.fromEntries(envelope.thresholds.map((t) => [t.id, t]));
  assert.equal(byId.temperature_on.value, 29);
  assert.equal(byId.temperature_off.value, 25);
  assert.equal(byId.humidity_on.value, 93.4);
  assert.equal(byId.humidity_off.value, 81);
  assert.equal(byId.temperature_on.exported, true);
  assert.equal(byId.temperature_on.unit, '°C');
  assert.equal(byId.humidity_on.unit, '%');
  // legacy prepare(): temperature spans at least 0..50; humidity 0..100
  assert.equal(byId.temperature_on.min, 0);
  assert.equal(byId.temperature_on.max, 50);
  assert.equal(byId.humidity_on.min, 0);
  assert.equal(byId.humidity_on.max, 100);
  assert.equal(byId.temperature_on.step, 0.1);
});

test('buildEnvelope: manual control_mode maps to auto_master off', () => {
  const { envelope } = buildEnvelope(normalizeInput(legacySnapshot({ control_mode: 'manual' })));
  assert.equal(envelope.groups[0].auto_master, false);
});

test('buildEnvelope: invalid devices are skipped with warnings', () => {
  const snap = legacySnapshot({
    devices: [
      { device_id: 'bad', name: '壞裝置', fan_entity: 'relay.x', temperature_entity: 'sensor.nt', humidity_entity: 'sensor.nh' },
      { device_id: 'half', name: '半綁定', fan_entity: 'fan.ok', temperature_entity: 'sensor.nt', humidity_entity: '' },
      legacySnapshot().devices[0],
    ],
  });
  const { envelope, warnings } = buildEnvelope(normalizeInput(snap));
  assert.equal(envelope.groups.length, 1);
  assert.equal(envelope.groups[0].rules.length, 2); // only the valid device survives
  assert.ok(warnings.some((w) => w.includes('壞裝置')));
  assert.ok(warnings.some((w) => w.includes('半綁定')));
});

test('buildEnvelope: missing policy / bad duration are handled', () => {
  const noPolicy = buildEnvelope(normalizeInput(legacySnapshot({ policy: null })));
  assert.equal(noPolicy.envelope.groups.length, 0);
  assert.ok(noPolicy.warnings.some((w) => w.includes('缺少 policy')));

  const badDuration = buildEnvelope(normalizeInput(legacySnapshot({ policy: { temperature_on: 29, temperature_off: 25, humidity_on: 93.4, humidity_off: 81, duration_seconds: 999999 } })));
  assert.equal(badDuration.envelope.groups[0].rules[0].duration_seconds, 0);
  assert.ok(badDuration.warnings.some((w) => w.includes('duration_seconds')));
});

test('buildEnvelope is deterministic (merge-mode idempotent ids)', () => {
  const a = buildEnvelope(normalizeInput(legacySnapshot()));
  const b = buildEnvelope(normalizeInput(legacySnapshot()));
  assert.equal(JSON.stringify(a.envelope), JSON.stringify(b.envelope));
});

test('multiple entries become multiple groups', () => {
  const data = { snapshots: [{ name: '甲場', snapshot: legacySnapshot() }, { name: '乙場', snapshot: legacySnapshot({ control_mode: 'manual' }) }] };
  const { envelope } = buildEnvelope(normalizeInput(data));
  assert.equal(envelope.groups.length, 2);
  assert.notEqual(envelope.groups[0].id, envelope.groups[1].id);
  assert.equal(envelope.groups[0].auto_master, true);
  assert.equal(envelope.groups[1].auto_master, false);
});

test('buildReport audits holds, legacy entities and warnings; card starter pre-fills bindings', () => {
  const snap = legacySnapshot({
    devices: [...legacySnapshot().devices, { device_id: 'bad', name: '壞', fan_entity: 'relay.x', temperature_entity: 'sensor.nt', humidity_entity: 'sensor.nh' }],
  });
  const entries = normalizeInput(snap);
  const { warnings } = buildEnvelope(entries);
  const { report, cardStarter } = buildReport(entries, warnings);
  // holds from runtime modes
  assert.ok(report.includes('手動持有'));
  assert.ok(report.includes('switch.south:手動持有(關)'));
  // legacy threshold entities flagged as disappearing with the old integration
  assert.ok(report.includes('退役後消失'));
  // warnings section lists the invalid device
  assert.ok(report.includes('壞'));
  // semantics table present
  assert.ok(report.includes('語意對照'));
  // card starter: valid devices pre-filled, invalid excluded
  assert.ok(cardStarter.includes('fan_entity: fan.north'));
  assert.ok(cardStarter.includes('fan_entity: switch.south'));
  assert.ok(!cardStarter.includes('relay.x'));
  assert.ok(cardStarter.includes('custom:uninus-greenhouse-fan-card'));
});
