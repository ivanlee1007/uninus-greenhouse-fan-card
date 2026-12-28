import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_TYPE, cleanConfig, escape, fanState, fmtReading, readNumberEntity,
  readSensor, subtitle, thresholdClass, thresholdViews, tileDiagnostics,
} from '../src/fan-model.js';

const state = (id, s, attributes = {}) => ({ entity_id: id, state: String(s), attributes });
const hassWith = (states) => ({ states: Object.fromEntries(states.map((s) => [s.entity_id, s])) });

test('cleanConfig applies defaults', () => {
  const c = cleanConfig({});
  assert.equal(c.type, CARD_TYPE);
  assert.equal(c.title, '溫室風扇');
  assert.equal(c.layout, 'auto');
  assert.equal(c.theme, 'dark');
  assert.equal(c.readings_layout, 'split');
  assert.equal(c.subtitle_mode, 'text');
  assert.equal(c.subtitle_text, '各區獨立感測 · 同群組共用門檻');
  assert.equal(c.show_device_details, true);
  assert.equal(c.lock_readings_right, false);
  assert.equal(c.hide_engine_info, false);
  assert.deepEqual(c.items, []);
  assert.equal(c.thresholds.temperature_on, '');
  assert.equal(c.auto_master_switch, '');
});

test('cleanConfig preserves hide_engine_info (strict boolean)', () => {
  assert.equal(cleanConfig({ hide_engine_info: true }).hide_engine_info, true);
  assert.equal(cleanConfig({ hide_engine_info: false }).hide_engine_info, false);
  assert.equal(cleanConfig({ hide_engine_info: 'yes' }).hide_engine_info, false);
});

test('cleanConfig normalizes items and drops invalid entity patterns', () => {
  const c = cleanConfig({ items: [
    { device_id: 'a1', name: '北區', fan_entity: 'fan.north', temperature_entity: 'sensor.t', humidity_entity: 'sensor.h' },
    { fan_entity: 'relay.bad', name: 'x' },
    { fan_entity: 'switch.ok', temperature_entity: 'fan.t' },
    'not-an-object',
  ] });
  assert.equal(c.items.length, 4);
  assert.equal(c.items[0].fan_entity, 'fan.north');
  assert.equal(c.items[0].temperature_entity, 'sensor.t');
  assert.equal(c.items[0].device_id, 'a1');
  assert.equal(c.items[1].fan_entity, '');
  assert.equal(c.items[2].fan_entity, 'switch.ok');
  assert.equal(c.items[2].temperature_entity, '');
  assert.equal(c.items[3].name, '');
});

test('cleanConfig accepts legacy name as title fallback', () => {
  assert.equal(cleanConfig({ name: '舊卡標題' }).title, '舊卡標題');
  assert.equal(cleanConfig({ title: '新標題', name: '舊卡標題' }).title, '新標題');
});

test('cleanConfig threshold entities accept number/input_number only', () => {
  const c = cleanConfig({ thresholds: {
    temperature_on: 'input_number.t_on', temperature_off: 'number.t_off',
    humidity_on: 'sensor.h', humidity_off: 'input_number.h_off',
  } });
  assert.equal(c.thresholds.temperature_on, 'input_number.t_on');
  assert.equal(c.thresholds.temperature_off, 'number.t_off');
  assert.equal(c.thresholds.humidity_on, '');
  assert.equal(c.thresholds.humidity_off, 'input_number.h_off');
});

test('cleanConfig auto_master_switch accepts switch only', () => {
  assert.equal(cleanConfig({ auto_master_switch: 'switch.auto' }).auto_master_switch, 'switch.auto');
  assert.equal(cleanConfig({ auto_master_switch: 'fan.auto' }).auto_master_switch, '');
});

test('cleanConfig layout/theme/readings whitelists', () => {
  assert.equal(cleanConfig({ layout: '2' }).layout, '2');
  assert.equal(cleanConfig({ layout: 1 }).layout, '1');
  assert.equal(cleanConfig({ layout: '9' }).layout, 'auto');
  assert.equal(cleanConfig({ theme: 'light' }).theme, 'light');
  assert.equal(cleanConfig({ theme: 'blue' }).theme, 'dark');
  assert.equal(cleanConfig({ readings_layout: 'columns' }).readings_layout, 'columns');
  assert.equal(cleanConfig({ readings_layout: 'nope' }).readings_layout, 'split');
});

test('readSensor validates unit, device class and finiteness', () => {
  const ok = state('sensor.t', '28.5', { unit_of_measurement: '°C', device_class: 'temperature' });
  assert.equal(readSensor(ok, 'temperature'), 28.5);
  assert.ok(Number.isNaN(readSensor(state('sensor.t', '28.5', { unit_of_measurement: '°F' }), 'temperature')));
  assert.ok(Number.isNaN(readSensor(state('sensor.t', '28.5', { unit_of_measurement: '°C', device_class: 'humidity' }), 'temperature')));
  // missing device_class is allowed (legacy integration tolerated it)
  assert.equal(readSensor(state('sensor.t', '28.5', { unit_of_measurement: '°C' }), 'temperature'), 28.5);
  for (const bad of ['unknown', 'unavailable', '', 'none', 'on', '12abc']) {
    assert.ok(Number.isNaN(readSensor(state('sensor.t', bad, { unit_of_measurement: '°C' }), 'temperature')), `should reject ${bad}`);
  }
  assert.ok(Number.isNaN(readSensor(undefined, 'temperature')));
  assert.ok(Number.isNaN(readSensor(state('fan.x', '28.5', { unit_of_measurement: '°C' }), 'temperature')));
  const hum = state('sensor.h', '76', { unit_of_measurement: '%', device_class: 'humidity' });
  assert.equal(readSensor(hum, 'humidity'), 76);
});

test('readNumberEntity reads generic numeric entities', () => {
  assert.equal(readNumberEntity(state('number.x', '29')), 29);
  assert.equal(readNumberEntity(state('input_number.x', ' 25.5 ')), 25.5);
  assert.ok(Number.isNaN(readNumberEntity(state('input_number.x', 'unavailable'))));
  assert.ok(Number.isNaN(readNumberEntity(undefined)));
});

test('thresholdViews maps the four bound entities', () => {
  const h = hassWith([state('input_number.on', '29', {}), state('input_number.off', '25', {})]);
  const c = cleanConfig({ thresholds: { temperature_on: 'input_number.on', temperature_off: 'input_number.off' } });
  const v = thresholdViews(c, h);
  assert.equal(v.temperature_on, 29);
  assert.equal(v.temperature_off, 25);
  assert.ok(Number.isNaN(v.humidity_on));
  assert.ok(Number.isNaN(v.humidity_off));
});

test('thresholdClass uses strict on/off boundaries', () => {
  assert.equal(thresholdClass(29.6, 29, 25), 'high');
  assert.equal(thresholdClass(29, 29, 25), 'normal');
  assert.equal(thresholdClass(24.9, 29, 25), 'low');
  assert.equal(thresholdClass(25, 29, 25), 'normal');
  assert.equal(thresholdClass(27, 29, 25), 'normal');
  assert.equal(thresholdClass(NaN, 29, 25), 'normal');
  assert.equal(thresholdClass(27, NaN, 25), 'normal');
  assert.equal(thresholdClass(27, 29, NaN), 'normal');
});

test('fanState maps entity states', () => {
  assert.equal(fanState(state('fan.x', 'on')), 'on');
  assert.equal(fanState(state('fan.x', 'off')), 'off');
  assert.equal(fanState(state('fan.x', 'unavailable')), 'unknown');
  assert.equal(fanState(state('fan.x', 'unknown')), 'unknown');
  assert.equal(fanState(undefined), null);
  assert.equal(fanState(state('fan.x', '')), null);
});

test('subtitle resolves text and entity modes with guards', () => {
  const base = cleanConfig({});
  assert.equal(subtitle(base, null), base.subtitle_text);
  const h = hassWith([state('sensor.wind', '3.2', { unit_of_measurement: 'm/s' })]);
  const c = cleanConfig({ subtitle_mode: 'entity', subtitle_entity: 'sensor.wind' });
  assert.equal(subtitle(c, h), '3.2 m/s');
  const noUnit = cleanConfig({ subtitle_mode: 'entity', subtitle_entity: 'sensor.wind', subtitle_unit: false });
  assert.equal(subtitle(noUnit, h), '3.2');
  const missing = cleanConfig({ subtitle_mode: 'entity', subtitle_entity: 'sensor.gone' });
  assert.equal(subtitle(missing, h), '—');
  const unk = hassWith([state('sensor.u', 'unknown', {})]);
  assert.equal(subtitle(c, unk), '—');
  const attr = cleanConfig({ subtitle_mode: 'entity', subtitle_entity: 'sensor.wind', subtitle_attribute: 'friendly_name' });
  assert.equal(subtitle(attr, h), '—');
  const long = hassWith([state('sensor.l', 'x'.repeat(300), {})]);
  const longCfg = cleanConfig({ subtitle_mode: 'entity', subtitle_entity: 'sensor.l' });
  assert.equal(subtitle(longCfg, long).length, 256);
});

test('escape neutralizes markup', () => {
  assert.equal(escape(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(escape(null), '');
  assert.equal(escape(undefined), '');
});

test('fmtReading formats finite values only', () => {
  assert.equal(fmtReading(28.44), '28.4');
  assert.equal(fmtReading(29), '29.0');
  assert.equal(fmtReading(NaN), '—');
});

test('tileDiagnostics reports binding problems, empty when healthy', () => {
  const h = hassWith([
    state('fan.a', 'on'),
    state('sensor.at', '28', { unit_of_measurement: '°C', device_class: 'temperature' }),
    state('sensor.ah', '70', { unit_of_measurement: '%', device_class: 'humidity' }),
    state('fan.b', 'off'),
    state('fan.c', 'off'),
    state('sensor.ct', '28', { unit_of_measurement: '°F' }),
    state('sensor.ch', '70', { unit_of_measurement: '%' }),
  ]);
  const good = cleanConfig({ items: [{ fan_entity: 'fan.a', temperature_entity: 'sensor.at', humidity_entity: 'sensor.ah' }] }).items[0];
  assert.equal(tileDiagnostics(good, h), '');
  const noSensor = cleanConfig({ items: [{ fan_entity: 'fan.b' }] }).items[0];
  assert.equal(tileDiagnostics(noSensor, h), '手動裝置 · 無自動感測');
  const halfPair = cleanConfig({ items: [{ fan_entity: 'fan.b', temperature_entity: 'sensor.at' }] }).items[0];
  assert.equal(tileDiagnostics(halfPair, h), '感測器配對不完整(須成對綁定)');
  const badSensor = cleanConfig({ items: [{ fan_entity: 'fan.c', temperature_entity: 'sensor.ct', humidity_entity: 'sensor.ch' }] }).items[0];
  assert.equal(tileDiagnostics(badSensor, h), '感測值無法使用');
  const missingFan = cleanConfig({ items: [{ fan_entity: 'fan.gone', temperature_entity: 'sensor.at', humidity_entity: 'sensor.ah' }] }).items[0];
  assert.equal(tileDiagnostics(missingFan, h), '風扇實體未綁定或不存在');
  const unbound = cleanConfig({ items: [{}] }).items[0];
  assert.equal(tileDiagnostics(unbound, h), '風扇實體未綁定或不存在');
});

test('M3 write mapping: threshold/switch/fan services', async () => {
  const { thresholdService, switchService, fanService } = await import('../src/fan-model.js');
  assert.deepEqual(thresholdService('number.x'), { domain: 'number', service: 'set_value', entity_id: 'number.x' });
  assert.deepEqual(thresholdService('input_number.y'), { domain: 'input_number', service: 'set_value', entity_id: 'input_number.y' });
  assert.equal(thresholdService('sensor.z'), null);
  assert.equal(thresholdService(''), null);
  assert.equal(thresholdService(null), null);
  assert.deepEqual(switchService('switch.auto', false), { domain: 'switch', service: 'turn_off', entity_id: 'switch.auto' });
  assert.deepEqual(switchService('switch.auto', true), { domain: 'switch', service: 'turn_on', entity_id: 'switch.auto' });
  assert.equal(switchService('fan.x', true), null);
  assert.deepEqual(fanService('fan.north', true), { domain: 'fan', service: 'turn_on', entity_id: 'fan.north' });
  assert.deepEqual(fanService('switch.pump', false), { domain: 'switch', service: 'turn_off', entity_id: 'switch.pump' });
  assert.equal(fanService('sensor.t', true), null);
  assert.equal(fanService(undefined, true), null);
});

test('M3 numberBounds fail-safe defaults', async () => {
  const { numberBounds } = await import('../src/fan-model.js');
  assert.deepEqual(numberBounds(state('number.x', '29', { min: 20, max: 35, step: 0.5 })), { min: 20, max: 35, step: 0.5 });
  assert.deepEqual(numberBounds(undefined), { min: 0, max: 100, step: 0.1 });
  assert.deepEqual(numberBounds(state('number.x', '29', {})), { min: 0, max: 100, step: 0.1 });
  // max <= min falls back to 100; non-positive step falls back to 0.1
  assert.deepEqual(numberBounds(state('number.x', '29', { min: 30, max: 20, step: -1 })), { min: 30, max: 100, step: 0.1 });
});
