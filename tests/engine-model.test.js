import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actionTargetsFan, detectEngine, engineConditionChips, fmtEpochTime, matchEngineToItems,
} from '../src/engine-model.js';

const state = (id, s, attributes = {}) => ({ entity_id: id, state: String(s), attributes });
const hassWith = (states) => ({ states: Object.fromEntries(states.map((s) => [s.entity_id, s])) });

// Engine sensor fixtures mirroring the real attribute shapes (sensor.py).
const ruleResult = (id, group, fan, matched = true) => state(id, matched ? 'match' : 'no_match', {
  friendly_name: id, rule_id: 'r1', group_id: group, group: '測試群組',
  actions: [{ kind: 'device_turn_on', target: fan, service: null, event_type: null, data: null, delay_after: null, on_failure: null }],
  conditions: [{ kind: 'compare', sensor: 'sensor.t', op: 'gt', resolved: 29, current: 30.2, matched: true }],
  last_fired: 1797760761.8, fired_count: 5, actuation_enabled: false,
});
const groupSummary = (id, group) => state(id, '1/2', {
  group_id: group, matched: 1, enabled_count: 2, enabled: true,
  rules: [{ id: 'r1', name: '規則一', enabled: true, matched: true }],
  auto_master: true, actuation_enabled: false, semantics: {},
});
const feedSensor = (id) => state(id, '群組·規則', {
  recent: [{ group: 'g', rule: 'r', ts: 1797760761.8 }], record_count: 3, actuation_enabled: false, semantics: {},
});
const faultSensor = (id, group) => state(id, 'off', { group_id: group, faults: [] });

test('detectEngine fingerprints all five sensor shapes', () => {
  const engine = detectEngine(hassWith([
    ruleResult('sensor.rule_a', 'g1', 'fan.north'),
    groupSummary('sensor.group_a', 'g1'),
    feedSensor('sensor.feed_a'),
    faultSensor('binary_sensor.fault_a', 'g1'),
    state('switch.auto', 'on', {}),
    state('sensor.plain', '42', { unit_of_measurement: '°C' }),
  ]).states);
  assert.equal(engine.results.length, 1);
  assert.equal(engine.summaries.length, 1);
  assert.equal(engine.feeds.length, 1);
  assert.equal(engine.faults.length, 1);
  assert.equal(engine.demands.length, 0);
  // non-engine entities are ignored
  assert.equal(engine.results.some((r) => r.id === 'sensor.plain'), false);
});

test('actionTargetsFan matches device kinds and fan/switch service_call', () => {
  assert.equal(actionTargetsFan({ kind: 'device_turn_on', target: 'fan.north' }, 'fan.north'), true);
  assert.equal(actionTargetsFan({ kind: 'device_turn_off', target: 'fan.north' }, 'fan.north'), true);
  assert.equal(actionTargetsFan({ kind: 'device_toggle', target: 'switch.pump' }, 'switch.pump'), true);
  assert.equal(actionTargetsFan({ kind: 'device_turn_on', target: 'fan.south' }, 'fan.north'), false);
  assert.equal(actionTargetsFan({ kind: 'service_call', service: 'fan.turn_on', data: { entity_id: 'fan.north' } }, 'fan.north'), true);
  assert.equal(actionTargetsFan({ kind: 'service_call', service: 'switch.turn_off', data: { entity_id: 'fan.north' } }, 'fan.north'), true);
  assert.equal(actionTargetsFan({ kind: 'service_call', service: 'light.turn_on', data: { entity_id: 'fan.north' } }, 'fan.north'), false);
  assert.equal(actionTargetsFan({ kind: 'service_call', service: 'fan.turn_on' }, 'fan.north'), false);
  // group-member blind spot: no direct target -> never matches (plan §3.5)
  assert.equal(actionTargetsFan({ kind: 'device_turn_on', target: '', group: 'g1' }, 'fan.north'), false);
  assert.equal(actionTargetsFan(null, 'fan.north'), false);
  assert.equal(actionTargetsFan({ kind: 'device_turn_on', target: 'fan.north' }, ''), false);
});

test('matchEngineToItems links results, summaries and faults per fan', () => {
  const engine = detectEngine(hassWith([
    ruleResult('sensor.rule_a', 'g1', 'fan.north'),
    groupSummary('sensor.group_a', 'g1'),
    faultSensor('binary_sensor.fault_a', 'g1'),
    feedSensor('sensor.feed_a'),
  ]).states);
  const items = [{ fan_entity: 'fan.north' }, { fan_entity: 'fan.south' }];
  const match = matchEngineToItems(engine, items);
  assert.equal(match.hasEngine, true);
  assert.equal(match.matchedFanCount, 1);
  assert.equal(match.fans['fan.north'].results.length, 1);
  assert.equal(match.fans['fan.north'].summaries.length, 1);
  assert.equal(match.fans['fan.north'].faults.length, 1);
  assert.equal(match.fans['fan.south'].results.length, 0);
  assert.equal(match.fans['fan.south'].summaries.length, 0);
});

test('engineConditionChips renders compare/band/state/attribute snapshots', () => {
  const chips = engineConditionChips([
    { kind: 'compare', sensor: 'sensor.t', op: 'gt', resolved: 29, current: 30.2, matched: true },
    { kind: 'band', sensor: 'sensor.h', zone: 'high', low: 80, high: 95, current: 90, computed_zone: 'high', matched: false },
    { kind: 'state', sensor: 'fan.north', op: 'eq', value: 'off', current: 'on', matched: false },
    { kind: 'attribute', sensor: 'sensor.t', attr: 'unit', op: 'eq', resolved: '°C', current: '°C', matched: true },
    { kind: 'compare', sensor: 'sensor.x', op: 'gt', resolved: 5, current: 'unavailable', matched: false },
  ], '最近評估');
  assert.equal(chips.length, 5);
  assert.deepEqual(chips[0], { k: 'sensor.t', cls: 'ok', txt: '> 29 · 最近評估 30.2' });
  assert.equal(chips[1].cls, 'no');
  assert.equal(chips[2].txt, '= off · 最近評估 on');
  assert.equal(chips[3].k, 'sensor.t.unit');
  assert.equal(chips[3].cls, 'ok');
  assert.equal(chips[4].cls, 'wn'); // no-reading current -> undecided
});

test('fmtEpochTime formats epoch seconds as HH:MM', () => {
  assert.match(fmtEpochTime(1797760761.8), /^\d{2}:\d{2}$/);
  assert.equal(fmtEpochTime(null), '');
  assert.equal(fmtEpochTime(''), '');
  assert.equal(fmtEpochTime('abc'), '');
});
