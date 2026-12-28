import test from 'node:test';
import assert from 'node:assert/strict';
import { bandGradient, buildCardMarkup, fmtLimit, gaugePct, thresholdScale } from '../src/fan-view.js';
import { cleanConfig } from '../src/fan-model.js';

const state = (id, s, attributes = {}) => ({ entity_id: id, state: String(s), attributes });
const hassWith = (states) => ({ states: Object.fromEntries(states.map((s) => [s.entity_id, s])) });

const tempAttrs = { unit_of_measurement: '°C', device_class: 'temperature' };
const humAttrs = { unit_of_measurement: '%', device_class: 'humidity' };

const sampleHass = () => hassWith([
  state('fan.north', 'on'),
  state('fan.south', 'off'),
  state('sensor.north_t', '29.6', tempAttrs),
  state('sensor.north_h', '70', humAttrs),
  state('sensor.south_t', '24.0', tempAttrs),
  state('sensor.south_h', '95.0', humAttrs),
  state('input_number.t_on', '29', {}),
  state('input_number.t_off', '25', {}),
]);

const sampleConfig = () => cleanConfig({
  title: '溫室風扇',
  items: [
    { device_id: 'd1', name: '北區循環扇', fan_entity: 'fan.north', temperature_entity: 'sensor.north_t', humidity_entity: 'sensor.north_h' },
    { device_id: 'd2', name: '南區排氣扇', fan_entity: 'fan.south', temperature_entity: 'sensor.south_t', humidity_entity: 'sensor.south_h' },
  ],
  thresholds: { temperature_on: 'input_number.t_on', temperature_off: 'input_number.t_off' },
});

test('markup structure: brand, title, subtitle, summary pill', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(html.startsWith('<style>'));
  assert.ok(html.includes('<section class="card layout-auto">'));
  assert.ok(html.includes('UNiNUS / GREENHOUSE'));
  assert.ok(html.includes('<h2>溫室風扇</h2>'));
  assert.ok(html.includes('各區獨立感測 · 同群組共用門檻'));
  assert.ok(html.includes('● 1 / 2 臺開啟'));
  assert.ok(html.includes('<p class="card-note">動畫依開關回報</p>'));
});

test('tiles carry legacy badge labels, states and data-key', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(html.includes('class="fan-item running" data-key="[&quot;d1&quot;,0]"'));
  assert.ok(html.includes('class="fan-item off" data-key="[&quot;d2&quot;,1]"'));
  assert.ok(html.includes('● 已開啟'));
  assert.ok(html.includes('● 已關閉'));
  assert.ok(html.includes('title="北區循環扇"'));
});

test('unknown fan state renders 未知 badge with error class', () => {
  const hass = hassWith([state('fan.north', 'unavailable'), state('fan.south', 'off')]);
  const html = buildCardMarkup(sampleConfig(), hass);
  assert.ok(html.includes('● 未知'));
  assert.ok(html.includes('fan-item off error'));
  assert.ok(html.includes('風扇狀態無法使用'));
});

test('readings format, unavailable and threshold classes', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(html.includes('<strong>29.6<small> °C</small></strong>'));
  assert.ok(html.includes('<strong>24.0<small> °C</small></strong>'));
  // 29.6 > on(29) -> threshold-high on temperature
  assert.match(html, /live-line threshold-high"[^>]*title="sensor.north_t"/);
  // 24.0 < off(25) -> threshold-low on temperature
  assert.match(html, /live-line threshold-low"[^>]*title="sensor.south_t"/);
  // humidity 70/95 with no humidity thresholds bound -> neutral
  assert.match(html, /live-line"[^>]*title="sensor.north_h"/);
  // missing sensor -> unavailable line + dash
  const hass = hassWith([state('fan.north', 'on'), state('fan.south', 'off')]);
  const html2 = buildCardMarkup(sampleConfig(), hass);
  assert.ok(html2.includes('live-line unavailable'));
  assert.ok(html2.includes('<strong>—<small> °C</small></strong>'));
});

test('threshold styling is gated on auto mode (switch off = manual)', () => {
  const hass = hassWith([...Object.values(sampleHass().states), state('switch.auto', 'off')]);
  const config = cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto' });
  const html = buildCardMarkup(config, hass);
  assert.ok(!html.includes('live-line threshold-high'), 'manual mode must not style readings');
  assert.ok(!html.includes('live-line threshold-low'), 'manual mode must not style readings');
  assert.ok(html.includes('手動'));
  assert.ok(html.includes('aria-checked="false"'));
});

test('more-info hooks only when the entity exists in states', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(html.includes('data-more-info="fan.north"'));
  assert.ok(html.includes('data-more-info="sensor.north_t"'));
  const html2 = buildCardMarkup(sampleConfig(), hassWith([state('fan.north', 'on')]));
  assert.ok(!html2.includes('data-more-info="fan.south"'));
  assert.ok(!html2.includes('data-more-info="sensor.north_t"'));
});

test('diagnostics reason line; hidden when show_device_details false', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(html.includes('<p class="reason" title="">'));
  const config = cleanConfig({ ...sampleConfig(), show_device_details: false });
  const html2 = buildCardMarkup(config, sampleHass());
  assert.ok(!html2.includes('<div class="device-details">'));
});

test('global strip visibility and limit values', () => {
  // nothing bound -> no strip
  const bare = cleanConfig({ items: [{ fan_entity: 'fan.north' }] });
  const html = buildCardMarkup(bare, sampleHass());
  assert.ok(!html.includes('<details class="global"'));
  // thresholds bound -> strip with summary values; the v1.0.2 gauges render
  // and an unbound metric shows as a disabled grip (no more 未綁定 text rows).
  const withStrip = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(withStrip.includes('29.0 / 25.0 °C'));
  assert.ok(withStrip.includes('— / — %'));
  assert.ok(withStrip.includes('threshold-group'));
  assert.ok(withStrip.includes('aria-disabled="true"'));
  // switch bound -> mode switch present, disabled in M1, checked when on
  const config = cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto' });
  const hass = hassWith([...Object.values(sampleHass().states), state('switch.auto', 'on')]);
  const html2 = buildCardMarkup(config, hass);
  assert.ok(html2.includes('class="mode-switch"'));
  assert.ok(html2.includes('aria-checked="true"'));
  assert.ok(html2.includes('disabled'));
  assert.ok(html2.includes('<span>自動</span>'));
});

test('details open state follows options.expanded', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass(), { expanded: true });
  assert.ok(html.includes('<details class="global" open>'));
});

test('layout and readings variant classes', () => {
  const config = cleanConfig({ ...sampleConfig(), layout: '2', lock_readings_right: true, readings_layout: 'columns' });
  const html = buildCardMarkup(config, sampleHass());
  assert.ok(html.includes('<section class="card layout-2 readings-right readings-columns">'));
});

test('markup escapes untrusted item names', () => {
  const config = cleanConfig({ items: [{ name: '<img src=x onerror=alert(1)>', fan_entity: 'fan.north' }] });
  const html = buildCardMarkup(config, sampleHass());
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('subtitle entity mode appears in header', () => {
  const config = cleanConfig({ subtitle_mode: 'entity', subtitle_entity: 'sensor.wind' });
  const hass = hassWith([state('sensor.wind', '3.2', { unit_of_measurement: 'm/s' })]);
  const html = buildCardMarkup(config, hass);
  assert.ok(html.includes('<p class="sub">3.2 m/s</p>'));
});

test('empty items render the placeholder note', () => {
  const html = buildCardMarkup(cleanConfig({}), sampleHass());
  assert.ok(html.includes('尚未設定風扇子卡。'));
  assert.ok(html.includes('● 0 / 0 臺開啟'));
});

test('fmtLimit formats finite values only', () => {
  assert.equal(fmtLimit(29), '29.0');
  assert.equal(fmtLimit(25.44), '25.4');
  assert.equal(fmtLimit(NaN), '—');
});

// --- M3: engine layer in markup -------------------------------------------

const engineStates = () => hassWith([
  state('fan.north', 'on'), state('fan.south', 'off'),
  state('sensor.north_t', '29.6', tempAttrs), state('sensor.north_h', '70', humAttrs),
  state('sensor.south_t', '24.0', tempAttrs), state('sensor.south_h', '95.0', humAttrs),
  state('input_number.t_on', '29', { min: 20, max: 35, step: 0.5 }),
  state('input_number.t_off', '25', { min: 20, max: 35, step: 0.5 }),
  state('input_number.h_on', '93.4', { min: 50, max: 100, step: 0.5 }),
  state('input_number.h_off', '81', { min: 50, max: 100, step: 0.5 }),
  state('switch.auto', 'on'),
  state('sensor.rule_north', 'match', {
    friendly_name: '北區高溫開啟', group_id: 'g1',
    actions: [{ kind: 'device_turn_on', target: 'fan.north' }],
    conditions: [{ kind: 'compare', sensor: 'sensor.north_t', op: 'gt', resolved: 29, current: 29.6, matched: true }],
    last_fired: 1797760761.8, fired_count: 5, actuation_enabled: true,
  }),
  state('sensor.group_summary', '1/2', {
    group_id: 'g1', matched: 1, enabled_count: 2, enabled: true, rules: [],
    auto_master: true, actuation_enabled: true, semantics: {},
  }),
  state('sensor.engine_feed', 'x', { recent: [], record_count: 0, actuation_enabled: true, semantics: {} }),
  state('binary_sensor.group_fault', 'off', { group_id: 'g1', faults: [] }),
]);

test('M3: engine lines render per tile with status and chips', () => {
  const html = buildCardMarkup(sampleConfig(), engineStates());
  assert.ok(html.includes('engine-lines'));
  assert.match(html, /eng-dot hit/);
  assert.ok(html.includes('北區高溫開啟 命中'));
  assert.ok(html.includes('· 5 次'));
  assert.match(html, /&gt; 29 · 最近評估 29\.6/); // condition chip on matched rule (escaped)
  // south fan has no engine rules -> no engine-lines block on its tile
  const tiles = html.split('<article class="fan-item');
  assert.equal(tiles.length, 3);
  assert.ok(!tiles[2].includes('engine-lines'));
});

test('M3: D5 status row and fault note in global body', () => {
  const html = buildCardMarkup(sampleConfig(), engineStates());
  assert.ok(html.includes('引擎驅動(D5):<strong>開</strong>'));
  assert.ok(html.includes('群組命中 <strong>1/2</strong>'));
  assert.ok(!html.includes('<p class="fault-note">')); // bare class name lives in CSS
  // fault sensor ON -> note with count
  const faulted = hassWith([...Object.values(engineStates().states), state('binary_sensor.group_fault', 'on', { group_id: 'g1', faults: [{ kind: 'dangling' }] })]);
  const html2 = buildCardMarkup(sampleConfig(), faulted);
  assert.ok(html2.includes('結構故障 1 項'));
});

test('hide_engine_info: manual mode hides per-fan engine lines + D5 status', () => {
  const hass = hassWith([...Object.values(engineStates().states), state('switch.auto', 'off')]); // manual
  const hidden = buildCardMarkup(cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto', hide_engine_info: true }), hass);
  assert.ok(!hidden.includes('<div class="engine-lines">'));  // element-level marker (CSS carries the bare class)
  assert.ok(!hidden.includes('引擎驅動(D5)'));                 // D5 status row text
  const shown = buildCardMarkup(cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto' }), hass);
  assert.ok(shown.includes('<div class="engine-lines">'));    // baseline: same mode, option off
  assert.ok(shown.includes('引擎驅動(D5)'));
});

test('hide_engine_info: auto mode still shows engine info (option inert in auto)', () => {
  const hass = hassWith([...Object.values(engineStates().states), state('switch.auto', 'on')]); // auto
  const html = buildCardMarkup(cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto', hide_engine_info: true }), hass);
  assert.ok(html.includes('<div class="engine-lines">'));
  assert.ok(html.includes('引擎驅動(D5)'));
});

test('hide_engine_info: manual + structural fault hides the global fault note', () => {
  const faulted = hassWith([
    ...Object.values(engineStates().states),
    state('switch.auto', 'off'), // manual
    state('binary_sensor.group_fault', 'on', { group_id: 'g1', faults: [{ kind: 'dangling' }] }),
  ]);
  const hidden = buildCardMarkup(cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto', hide_engine_info: true }), faulted);
  assert.ok(!hidden.includes('<p class="fault-note">'));   // global structural note gated
  const shown = buildCardMarkup(cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto' }), faulted);
  assert.ok(shown.includes('結構故障 1 項'));               // baseline proves the gate
  // The M5 fault banner / faulted tiles are deliberately NOT gated (safety info,
  // user decision 2026-12-28) — their code path is unchanged by hide_engine_info.
});

test('v1.0.2: threshold gauges render for bound entities (no native sliders)', () => {
  const config = cleanConfig({ ...sampleConfig(), thresholds: {
    temperature_on: 'input_number.t_on', temperature_off: 'input_number.t_off',
    humidity_on: 'input_number.h_on', humidity_off: 'input_number.h_off',
  } });
  const html = buildCardMarkup(config, engineStates());
  // two threshold groups (temperature + humidity), each a gauge band + off/on
  // grips + value chips + min/max edges
  assert.ok(html.includes('data-group="temperature"'));
  assert.ok(html.includes('data-group="humidity"'));
  assert.ok(html.includes('data-band="temperature"'));
  assert.ok(html.includes('data-grip="temperature:off"'));
  assert.ok(html.includes('data-grip="temperature:on"'));
  assert.ok(html.includes('data-chip="humidity:on"'));
  assert.ok(html.includes('data-entity="input_number.t_on"'));
  assert.ok(html.includes('data-edge-min="temperature"'));
  // tri-band risk gradient legend
  assert.ok(html.includes('zone-legend'));
  assert.ok(html.includes('高於啟動上限（需啟動）'));
  // the M3 native range sliders are gone
  assert.ok(!html.includes('input type="range"'));
  // unbound side -> disabled grip; bound side -> draggable + data-entity
  const partial = cleanConfig({ ...sampleConfig(), thresholds: { temperature_on: 'input_number.t_on' } });
  const html2 = buildCardMarkup(partial, engineStates());
  assert.ok(html2.includes('grip on draggable'));           // temperature:on bound
  assert.ok(html2.includes('data-entity="input_number.t_on"'));
  assert.ok(html2.includes('aria-disabled="true"'));        // unbound grips
  assert.ok(!html2.includes('data-entity="input_number.h_on"')); // humidity unbound
});

test('M3: confirm bar renders only when requested', () => {
  const plain = buildCardMarkup(sampleConfig(), engineStates());
  assert.ok(plain.includes('<div class="confirm-slot"></div>'));
  assert.ok(!plain.includes('<div class="confirm-bar"')); // bare class name lives in CSS
  const asked = buildCardMarkup(sampleConfig(), engineStates(), { confirmOff: true });
  assert.ok(asked.includes('關閉自動控制?引擎將只記錄、不驅動風扇。'));
  assert.ok(asked.includes('data-confirm="off"'));
  assert.ok(asked.includes('data-confirm="cancel"'));
});

test('M3: no engine -> pure display, switch enabled when bound', () => {
  const html = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(!html.includes('<div class="engine-lines">'));
  assert.ok(!html.includes('<p class="engine-status">'));
  // mode switch is live in M3 (no disabled attr) when a switch is bound
  const config = cleanConfig({ ...sampleConfig(), auto_master_switch: 'switch.auto' });
  const html2 = buildCardMarkup(config, engineStates());
  assert.match(html2, /class="mode-switch"[^>]*aria-checked="true"/);
  assert.ok(!html2.includes('mode-switch" data-control-mode="manual" role="switch" aria-label="全域自動控制" aria-checked="true" disabled'));
});

// --- M5: fault banner, acknowledged capsule, manual gating ------------------

const m5Ts = () => Math.floor(Date.now() / 1000) - 600;

const m5Config = () => cleanConfig({
  title: '溫室風扇 · 北區',
  items: [
    { name: '北區循環扇', fan_entity: 'fan.north', temperature_entity: 'sensor.north_t', humidity_entity: 'sensor.north_h' },
    { name: '南區排氣扇', fan_entity: 'fan.south', temperature_entity: 'sensor.south_t', humidity_entity: 'sensor.south_h' },
  ],
  thresholds: {
    temperature_on: 'input_number.t_on', temperature_off: 'input_number.t_off',
    humidity_on: 'input_number.h_on', humidity_off: 'input_number.h_off',
  },
  auto_master_switch: 'switch.auto',
});

const faultHass = (extra = [], over = {}, ts = m5Ts()) => hassWith([
  state('fan.north', over.north ?? 'off'), state('fan.south', 'off'),
  state('sensor.north_t', '20', tempAttrs), state('sensor.north_h', '50', humAttrs),
  state('sensor.south_t', '20', tempAttrs), state('sensor.south_h', '50', humAttrs),
  state('input_number.t_on', '29', { min: 20, max: 35, step: 0.5 }),
  state('input_number.t_off', '25', { min: 20, max: 35, step: 0.5 }),
  state('input_number.h_on', '93.4', { min: 50, max: 100, step: 0.5 }),
  state('input_number.h_off', '81', { min: 50, max: 100, step: 0.5 }),
  state('switch.auto', over.switch ?? 'on'),
  state('sensor.rule_north', 'no_match', {
    friendly_name: '北區高溫開啟', group_id: 'g1',
    actions: [{ kind: 'device_turn_on', target: 'fan.north' }],
    conditions: [], last_fired: null, fired_count: 0, actuation_enabled: true,
  }),
  state('sensor.group_summary', '0/1', {
    friendly_name: '北區群組', group_id: 'g1', matched: 0, enabled_count: 1, rules: [],
    auto_master: true, actuation_enabled: true, semantics: {},
  }),
  state('sensor.engine_feed', 'x', {
    recent: [{ group: 'g', rule: 'r', ts, cooldown_skipped: false,
               actions: [{ kind: 'device_turn_on', target: 'fan.north', status: 'unconfirmed' }] }],
    record_count: 3, actuation_enabled: true, semantics: {},
  }),
  state('binary_sensor.group_fault', over.faultOn ? 'on' : 'off', {
    group_id: 'g1', faults: over.faultOn ? [{ kind: 'dangling' }] : [],
  }),
  ...extra,
]);

test('M5: unconfirmed fault renders the top banner with ack button', () => {
  const html = buildCardMarkup(m5Config(), faultHass());
  assert.ok(html.includes('<div class="fault-slot">'));
  assert.ok(html.includes('fault-banner'));
  assert.ok(html.includes('風扇故障'));
  assert.ok(html.includes('引擎記錄未確認'));
  assert.ok(html.includes('data-ack="1">已知悉</button>'));
  assert.ok(html.includes('<strong>北區循環扇</strong>'));
  assert.ok(html.includes('請檢查馬達、繼電器與電源'));
  assert.ok(html.includes('資料來源:引擎動態 feed 與故障感測器'));
  // banner sits at the very top of the card (before the header)
  assert.ok(html.indexOf('fault-banner') < html.indexOf('<header class="header">'));
});

test('M5: acknowledged fault collapses to the capsule; capsule re-expands', () => {
  const ts = m5Ts();
  const key = `fan.north|on|${ts}`;
  const acked = buildCardMarkup(m5Config(), faultHass([], {}, ts), { ackedFaults: [key] });
  assert.ok(!acked.includes('<div class="fault-banner"')); // bare class name lives in CSS
  assert.ok(acked.includes('<button class="fault-capsule"'));
  assert.ok(acked.includes('data-ack-open="1"'));
  assert.ok(acked.includes('北區循環扇'));
  assert.ok(acked.includes('已知悉'));
  assert.ok(acked.includes('點擊展開'));
  // a NEW fault (different key) re-shows the full banner (decision #8)
  const mixed = buildCardMarkup(m5Config(), faultHass(), { ackedFaults: ['fan.north|on|123'] });
  assert.ok(mixed.includes('fault-banner'));
});

test('M5: no faults → empty fault slot', () => {
  const html = buildCardMarkup(m5Config(), sampleHass());
  assert.ok(html.includes('<div class="fault-slot"></div>'));
});

test('M5: faulted tile shows 故障 badge, red class and reason override', () => {
  const html = buildCardMarkup(m5Config(), faultHass());
  assert.ok(html.includes('fan-item off faulted'));
  assert.ok(html.includes('● 故障'));
  assert.match(html, /class="reason"[^>]*>.*記錄未確認/);
  // the healthy sibling tile is untouched
  assert.ok(html.includes('fan-item off" data-key='));
});

test('M5: structural fault joins the banner with its own chip', () => {
  const html = buildCardMarkup(m5Config(), faultHass([], { faultOn: true }));
  assert.ok(html.includes('結構故障'));
  assert.ok(html.includes('北區群組'));
  // structural-only (no fan fault) → chip switches to 結構故障
  const noFeed = faultHass([state('sensor.engine_feed', 'x', { recent: [], record_count: 0, actuation_enabled: true, semantics: {} })], { faultOn: true });
  const html2 = buildCardMarkup(m5Config(), noFeed);
  assert.ok(html2.includes('<span class="b-chip">結構故障</span>'));
  assert.ok(html2.includes('結構故障 1 項'));
});

test('M5 decision 1(c): manual buttons gate on the auto_master switch', () => {
  const fanButtons = (html) => html.match(/<button data-fan="[^"]*" data-mode="[^"]*"[^>]*>/g) || [];
  // switch ON (auto) → buttons disabled with the engine-conflict hint
  const auto = buildCardMarkup(m5Config(), faultHass());
  const autoBtns = fanButtons(auto);
  assert.equal(autoBtns.length, 4);
  assert.ok(autoBtns.every((b) => b.includes('disabled')));
  assert.ok(auto.includes('自動模式下停用(引擎控制中)'));
  // switch OFF (manual) → buttons enabled, no disabled attr
  const manual = buildCardMarkup(m5Config(), faultHass([], { switch: 'off' }));
  assert.ok(fanButtons(manual).every((b) => !b.includes('disabled')));
  // switch bound but state unknown → fail closed
  const unknown = buildCardMarkup(m5Config(), faultHass([], { switch: 'unknown' }));
  assert.ok(fanButtons(unknown).every((b) => b.includes('disabled')));
  assert.ok(unknown.includes('自動控制開關狀態無法使用'));
  // no switch bound → card-only mode, buttons act
  const bare = cleanConfig({ ...m5Config(), auto_master_switch: '' });
  const bareHtml = buildCardMarkup(bare, faultHass());
  assert.ok(fanButtons(bareHtml).every((b) => !b.includes('disabled')));
});

// --- v1.0.2: threshold gauge geometry (pure helpers) ------------------------

test('gaugePct maps a value onto the scale and clamps', () => {
  const sc = { min: 20, max: 35 };
  assert.ok(Math.abs(gaugePct(sc, 20) - 0) < 1e-9);
  assert.ok(Math.abs(gaugePct(sc, 35) - 100) < 1e-9);
  assert.ok(Math.abs(gaugePct(sc, 27.5) - 50) < 1e-9);
  assert.equal(gaugePct(sc, 10), 0);    // below min → clamped
  assert.equal(gaugePct(sc, 99), 100);  // above max → clamped
  assert.equal(gaugePct(sc, NaN), 0);   // no reading → 0
});

test('thresholdScale uses the bound entities range, with fallback', () => {
  const hass = hassWith([
    state('input_number.t_on', '29', { min: 20, max: 35 }),
    state('input_number.t_off', '25', { min: 20, max: 35 }),
    state('input_number.h_on', '93.4', { min: 50, max: 100 }),
  ]);
  const config = cleanConfig({ thresholds: {
    temperature_on: 'input_number.t_on', temperature_off: 'input_number.t_off',
    humidity_on: 'input_number.h_on',
  } });
  assert.deepEqual(thresholdScale('temperature', hass, config), { min: 20, max: 35 });
  assert.deepEqual(thresholdScale('humidity', hass, config), { min: 50, max: 100 });
  // no min/max declared → legacy fixed fallback
  const bareHass = hassWith([state('input_number.x', '30', {})]);
  const bareConfig = cleanConfig({ thresholds: { temperature_on: 'input_number.x' } });
  assert.deepEqual(thresholdScale('temperature', bareHass, bareConfig), { min: 0, max: 50 });
  assert.deepEqual(thresholdScale('humidity', bareHass, bareConfig), { min: 0, max: 100 });
});

test('bandGradient builds a tri-band risk gradient at the off/on stops', () => {
  const sc = { min: 0, max: 100 };
  const g = bandGradient(sc, 25, 60);
  assert.ok(g.startsWith('linear-gradient(90deg,'));
  assert.ok(g.includes('var(--gauge-green)'));
  assert.ok(g.includes('var(--gauge-amber)'));
  assert.ok(g.includes('var(--gauge-red)'));
  // off=25 → 25% stop, on=60 → 60% stop
  assert.ok(g.includes('25.00%'), 'off stop at 25%');
  assert.ok(g.includes('60.00%'), 'on stop at 60%');
});
