import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAULT_GRACE_SECONDS, actionTargetsFan, collectFaults, detectEngine, deriveFanFaults,
  deriveStructuralFaults, engineConditionChips, engineGroupStatus, engineTileLines,
  faultKey, fmtEpochTime, matchEngineToItems,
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
const groupSummary = (id, group, autoMaster = true, actuation = false) => state(id, '1/2', {
  group_id: group, matched: 1, enabled_count: 2, enabled: true,
  rules: [{ id: 'r1', name: '規則一', enabled: true, matched: true }],
  auto_master: autoMaster, actuation_enabled: actuation, semantics: {},
});
const feedSensor = (id) => state(id, '群組·規則', {
  recent: [{ group: 'g', rule: 'r', ts: 1797760761.8 }], record_count: 3, actuation_enabled: false, semantics: {},
});
const faultSensor = (id, group, on = false, faults = []) => state(id, on ? 'on' : 'off', { group_id: group, faults });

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

test('engineTileLines maps result sensors to display lines', () => {
  const engine = detectEngine(hassWith([
    ruleResult('sensor.rule_a', 'g1', 'fan.north'),
    state('sensor.rule_b', 'disabled', {
      friendly_name: '停用規則', group_id: 'g1',
      actions: [{ kind: 'device_turn_on', target: 'fan.north' }],
      conditions: [], last_fired: null, fired_count: 0, actuation_enabled: true,
    }),
    state('sensor.rule_c', 'no_match', {
      group_id: 'g1',
      actions: [{ kind: 'device_turn_off', target: 'fan.north' }],
      conditions: [{ kind: 'compare', sensor: 'sensor.t', op: 'lt', resolved: 25, current: 26, matched: false }],
      last_fired: null, fired_count: 2, actuation_enabled: true,
    }),
  ]).states);
  const match = matchEngineToItems(engine, [{ fan_entity: 'fan.north' }]);
  const lines = engineTileLines(match.fans['fan.north']);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].status, 'hit');
  assert.equal(lines[0].name, 'sensor.rule_a'); // no friendly_name -> id fallback
  assert.equal(lines[0].count, 5);
  assert.equal(lines[0].chips.length, 1); // matched rule carries condition chips
  assert.equal(lines[1].status, 'off');
  assert.equal(lines[1].name, '停用規則');
  assert.equal(lines[1].chips.length, 0);
  assert.equal(lines[2].status, 'miss');
  assert.equal(lines[2].count, 2);
  assert.equal(lines[2].chips.length, 0); // unmatched rule: no chips
  assert.deepEqual(engineTileLines(null), []);
  assert.deepEqual(engineTileLines({}), []);
});

test('engineGroupStatus aggregates D5/auto_master/faults conservatively', () => {
  // summaries/faults only attach through results whose actions target the
  // card's fan — fixtures need a linking result per group (decision #4).
  const resultFor = (id, group) => state(id, 'match', {
    friendly_name: id, group_id: group,
    actions: [{ kind: 'device_turn_on', target: 'fan.north' }],
    conditions: [], last_fired: null, fired_count: 0, actuation_enabled: true,
  });
  const build = (results, summaries, faults) => {
    const engine = detectEngine(hassWith([...results, ...summaries, ...faults]).states);
    return matchEngineToItems(engine, [{ fan_entity: 'fan.north' }]);
  };
  // no summaries -> no status
  const none = engineGroupStatus(build([], [], []));
  assert.equal(none.hasSummaries, false);
  assert.equal(none.actuationOn, false);
  // all-on summaries -> D5 on
  const on = engineGroupStatus(build([resultFor('sensor.r1', 'g1')], [groupSummary('sensor.g1', 'g1', true, true)], []));
  assert.equal(on.hasSummaries, true);
  assert.equal(on.actuationOn, true);
  assert.equal(on.autoMasterOn, true);
  assert.equal(on.matched, 1);
  assert.equal(on.enabledCount, 2);
  // mixed actuation -> conservative OFF
  const mixed = engineGroupStatus(build([
    resultFor('sensor.r1', 'g1'), resultFor('sensor.r2', 'g2'),
  ], [
    groupSummary('sensor.g1', 'g1', true, true),
    groupSummary('sensor.g2', 'g2', true, false),
  ], []));
  assert.equal(mixed.actuationOn, false);
  assert.equal(mixed.enabledCount, 4);
  // fault sensors: only ON sensors count, summing their fault lists
  const faulted = engineGroupStatus(build([resultFor('sensor.r1', 'g1')], [groupSummary('sensor.g1', 'g1')], [
    faultSensor('binary_sensor.f1', 'g1', true, [{ kind: 'dangling' }, { kind: 'dangling' }]),
  ]));
  assert.equal(faulted.faultTotal, 2);
  const clean = engineGroupStatus(build([resultFor('sensor.r1', 'g1')], [groupSummary('sensor.g1', 'g1')], [
    faultSensor('binary_sensor.f1', 'g1', false, []),
  ]));
  assert.equal(clean.faultTotal, 0);
});

// --- M5: fault derivation ---------------------------------------------------

const feedWith = (records) => state('sensor.feed', 'x', {
  recent: records, record_count: records.length, actuation_enabled: true, semantics: {},
});
const rec = (ts, actions, over = {}) => ({ ts, group: 'g', rule: 'r', cooldown_skipped: false, actions, ...over });
const act = (kind, target, status) => ({ kind, target, status });
const itemsTwo = [{ fan_entity: 'fan.north' }, { fan_entity: 'fan.south' }];

test('deriveFanFaults: unconfirmed terminal is a fault; visible recovery clears it', () => {
  const now = 1000000;
  const engine = detectEngine(hassWith([
    feedWith([rec(now - 600, [act('device_turn_on', 'fan.north', 'unconfirmed')])]),
  ]).states);
  const stillOff = hassWith([state('fan.north', 'off', {})]);
  const faults = deriveFanFaults(engine, itemsTwo, stillOff, now);
  assert.equal(faults.length, 1);
  assert.equal(faults[0].fan, 'fan.north');
  assert.equal(faults[0].kind, 'on');
  assert.equal(faultKey(faults[0]), `fan.north|on|${now - 600}`);
  // recovered (fan now reports the commanded state) → condition gone (decision #8)
  const recovered = hassWith([state('fan.north', 'on', {})]);
  assert.deepEqual(deriveFanFaults(engine, itemsTwo, recovered, now), []);
  // fan unavailable: the engine's own verdict still stands
  const gone = hassWith([state('fan.north', 'unavailable', {})]);
  assert.equal(deriveFanFaults(engine, itemsTwo, gone, now).length, 1);
});

test('deriveFanFaults: executed fallback needs grace elapsed AND a contradiction', () => {
  const now = 1000000;
  const mk = (status, ts) => detectEngine(hassWith([feedWith([rec(ts, [act('device_turn_on', 'fan.north', status)])])]).states);
  const off = hassWith([state('fan.north', 'off', {})]);
  const on = hassWith([state('fan.north', 'on', {})]);
  const unavailable = hassWith([state('fan.north', 'unavailable', {})]);
  // grace elapsed + state contradicts → fault
  assert.equal(deriveFanFaults(mk('executed', now - FAULT_GRACE_SECONDS - 10), itemsTwo, off, now).length, 1);
  // still settling (within grace) → no fault
  assert.equal(deriveFanFaults(mk('executed', now - 10), itemsTwo, off, now).length, 0);
  // state matches the command → confirmed late, no fault
  assert.equal(deriveFanFaults(mk('executed', now - 200), itemsTwo, on, now).length, 0);
  // fan unavailable → no definitive contradiction on the inference path
  assert.equal(deriveFanFaults(mk('executed', now - 200), itemsTwo, unavailable, now).length, 0);
});

test('deriveFanFaults: non-fault statuses, skips and foreign targets', () => {
  const now = 1000000;
  for (const status of ['record-only', 'pending', 'failed', 'skipped', '']) {
    const engine = detectEngine(hassWith([feedWith([rec(now - 600, [act('device_turn_on', 'fan.north', status)])])]).states);
    const off = hassWith([state('fan.north', 'off', {})]);
    assert.equal(deriveFanFaults(engine, itemsTwo, off, now).length, 0, `status ${status || '(empty)'}`);
  }
  // cooldown-skipped records never fault
  const skipped = detectEngine(hassWith([feedWith([rec(now - 600, [act('device_turn_on', 'fan.north', 'unconfirmed')], { cooldown_skipped: true })])]).states);
  assert.equal(deriveFanFaults(skipped, itemsTwo, hassWith([state('fan.north', 'off', {})]), now).length, 0);
  // foreign targets (not this card's fans) never fault
  const foreign = detectEngine(hassWith([feedWith([rec(now - 600, [act('device_turn_on', 'fan.other', 'unconfirmed')])])]).states);
  assert.equal(deriveFanFaults(foreign, itemsTwo, hassWith([state('fan.north', 'off', {})]), now).length, 0);
  // turn_off unconfirmed + fan still on → kind off
  const offFault = detectEngine(hassWith([feedWith([rec(now - 600, [act('device_turn_off', 'fan.north', 'unconfirmed')])])]).states);
  const faults = deriveFanFaults(offFault, itemsTwo, hassWith([state('fan.north', 'on', {})]), now);
  assert.equal(faults.length, 1);
  assert.equal(faults[0].kind, 'off');
});

test('deriveFanFaults: dedupe keeps the newest record per fan+kind', () => {
  const now = 1000000;
  const engine = detectEngine(hassWith([
    feedWith([
      rec(now - 900, [act('device_turn_on', 'fan.north', 'unconfirmed')]),
      rec(now - 300, [act('device_turn_on', 'fan.north', 'unconfirmed')]),
    ]),
  ]).states);
  const faults = deriveFanFaults(engine, itemsTwo, hassWith([state('fan.north', 'off', {})]), now);
  assert.equal(faults.length, 1);
  assert.equal(faults[0].ts, now - 300);
});

test('deriveStructuralFaults: only ON fault sensors, one entry per group, named', () => {
  const engine = detectEngine(hassWith([
    ruleResult('sensor.rule_a', 'g1', 'fan.north'),
    groupSummary('sensor.group_a', 'g1'),
    state('sensor.group_a', '1/2', { friendly_name: '北區群組', group_id: 'g1', matched: 1, enabled_count: 2, rules: [], auto_master: true, actuation_enabled: true, semantics: {} }),
    faultSensor('binary_sensor.f1', 'g1', true, [{ kind: 'dangling' }, { kind: 'dangling' }]),
  ]).states);
  // override: friendly summary with a name
  engine.summaries = engine.summaries.map((s) => (s.id === 'sensor.group_a' ? { ...s, a: { ...s.a, friendly_name: '北區群組' } } : s));
  const match = matchEngineToItems(engine, [{ fan_entity: 'fan.north' }]);
  const faults = deriveStructuralFaults(match);
  assert.equal(faults.length, 1);
  assert.equal(faults[0].key, 'structural|g1');
  assert.equal(faults[0].name, '北區群組');
  assert.equal(faults[0].count, 2);
  // OFF fault sensor → no entry
  const offEngine = detectEngine(hassWith([
    ruleResult('sensor.rule_a', 'g1', 'fan.north'),
    groupSummary('sensor.group_a', 'g1'),
    faultSensor('binary_sensor.f1', 'g1', false, []),
  ]).states);
  assert.deepEqual(deriveStructuralFaults(matchEngineToItems(offEngine, [{ fan_entity: 'fan.north' }])), []);
});

test('collectFaults bundles fan + structural sources', () => {
  const now = 1000000;
  const engine = detectEngine(hassWith([
    ruleResult('sensor.rule_a', 'g1', 'fan.north'),
    groupSummary('sensor.group_a', 'g1'),
    faultSensor('binary_sensor.f1', 'g1', true, [{ kind: 'dangling' }]),
    feedWith([rec(now - 600, [act('device_turn_on', 'fan.north', 'unconfirmed')])]),
  ]).states);
  const match = matchEngineToItems(engine, [{ fan_entity: 'fan.north' }]);
  const hass = hassWith([state('fan.north', 'off', {}), state('binary_sensor.f1', 'on', { group_id: 'g1', faults: [{ kind: 'dangling' }] })]);
  const { fanFaults, structuralFaults } = collectFaults(engine, match, [{ fan_entity: 'fan.north' }], hass, now);
  assert.equal(fanFaults.length, 1);
  assert.equal(structuralFaults.length, 1);
});
