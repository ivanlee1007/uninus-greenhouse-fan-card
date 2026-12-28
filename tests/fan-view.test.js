import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCardMarkup, fmtLimit } from '../src/fan-view.js';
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
  // thresholds bound -> strip with values and 未綁定 rows for humidity
  const withStrip = buildCardMarkup(sampleConfig(), sampleHass());
  assert.ok(withStrip.includes('29.0 / 25.0 °C'));
  assert.ok(withStrip.includes('— / — %'));
  assert.ok(withStrip.includes('未綁定'));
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
