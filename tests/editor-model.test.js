import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorChange, SCALAR_FIELDS, THRESHOLD_FIELDS, ITEM_FIELDS } from '../src/editor-model.js';
import { cleanConfig } from '../src/fan-model.js';

const base = () => cleanConfig({
  title: '溫室風扇',
  items: [
    { device_id: 'd1', name: '北區', fan_entity: 'fan.north', temperature_entity: 'sensor.nt', humidity_entity: 'sensor.nh' },
    { device_id: 'd2', name: '南區', fan_entity: 'fan.south', temperature_entity: 'sensor.st', humidity_entity: 'sensor.sh' },
  ],
  thresholds: { temperature_on: 'input_number.t_on', temperature_off: 'input_number.t_off' },
});

test('scalar field changes round-trip through cleanConfig', () => {
  const next = applyEditorChange(base(), { kind: 'scalar', field: 'title' }, '新標題');
  assert.equal(next.title, '新標題');
  const layout = applyEditorChange(base(), { kind: 'scalar', field: 'layout' }, '2');
  assert.equal(layout.layout, '2');
  const bad = applyEditorChange(base(), { kind: 'scalar', field: 'layout' }, '9');
  assert.equal(bad.layout, 'auto'); // enum normalized by cleanConfig
});

test('scalar hide_engine_info round-trips through cleanConfig', () => {
  const on = applyEditorChange(base(), { kind: 'scalar', field: 'hide_engine_info' }, true);
  assert.equal(on.hide_engine_info, true);
  assert.equal(cleanConfig(on).hide_engine_info, true);
  const off = applyEditorChange(on, { kind: 'scalar', field: 'hide_engine_info' }, false);
  assert.equal(off.hide_engine_info, false);
});

test('scalar field allowlist rejects unknown fields', () => {
  const next = applyEditorChange(base(), { kind: 'scalar', field: 'evil' }, 'x');
  assert.equal(next.evil, undefined);
  assert.equal(SCALAR_FIELDS.includes('evil'), false);
});

test('threshold field changes', () => {
  const next = applyEditorChange(base(), { kind: 'threshold', field: 'humidity_on' }, 'input_number.h_on');
  assert.equal(next.thresholds.humidity_on, 'input_number.h_on');
  assert.equal(next.thresholds.temperature_on, 'input_number.t_on'); // preserved
  const bad = applyEditorChange(base(), { kind: 'threshold', field: 'temperature_on' }, 'fan.x');
  assert.equal(bad.thresholds.temperature_on, ''); // wrong domain normalized away
});

test('item field changes', () => {
  const next = applyEditorChange(base(), { kind: 'item', index: 1, field: 'name' }, '南區排氣');
  assert.equal(next.items[1].name, '南區排氣');
  assert.equal(next.items[0].name, '北區'); // untouched
  const bad = applyEditorChange(base(), { kind: 'item', index: 1, field: 'fan_entity' }, 'relay.x');
  assert.equal(bad.items[1].fan_entity, ''); // invalid domain dropped
  const oob = applyEditorChange(base(), { kind: 'item', index: 99, field: 'name' }, 'x');
  assert.equal(oob.items.length, 2); // out-of-range is a no-op
});

test('item allowlist and index safety', () => {
  assert.deepEqual([...ITEM_FIELDS].sort(), ['fan_entity', 'humidity_entity', 'name', 'temperature_entity']);
  assert.deepEqual([...THRESHOLD_FIELDS].sort(), ['humidity_off', 'humidity_on', 'temperature_off', 'temperature_on']);
});

test('items add / remove / move', () => {
  const added = applyEditorChange(base(), { kind: 'items', action: 'add' }, null);
  assert.equal(added.items.length, 3);
  assert.deepEqual(added.items[2], { device_id: '', name: '', fan_entity: '', temperature_entity: '', humidity_entity: '' });

  const removed = applyEditorChange(base(), { kind: 'items', action: 'remove', index: 0 }, null);
  assert.equal(removed.items.length, 1);
  assert.equal(removed.items[0].device_id, 'd2');

  const oobRemove = applyEditorChange(base(), { kind: 'items', action: 'remove', index: 9 }, null);
  assert.equal(oobRemove.items.length, 2);

  const up = applyEditorChange(base(), { kind: 'items', action: 'up', index: 1 }, null);
  assert.equal(up.items[0].device_id, 'd2');
  assert.equal(up.items[1].device_id, 'd1');

  const down = applyEditorChange(base(), { kind: 'items', action: 'down', index: 0 }, null);
  assert.equal(down.items[0].device_id, 'd2');
  assert.equal(down.items[1].device_id, 'd1');

  const edgeUp = applyEditorChange(base(), { kind: 'items', action: 'up', index: 0 }, null);
  assert.equal(edgeUp.items[0].device_id, 'd1'); // already at top: no-op
});

test('applyEditorChange never mutates the input config', () => {
  const before = base();
  const snapshot = JSON.stringify(before);
  applyEditorChange(before, { kind: 'scalar', field: 'title' }, '改標題');
  applyEditorChange(before, { kind: 'items', action: 'add' }, null);
  assert.equal(JSON.stringify(before), snapshot);
});

test('unknown target shapes are cleaned no-ops', () => {
  const next = applyEditorChange(base(), null, 'x');
  assert.equal(next.title, '溫室風扇');
  const next2 = applyEditorChange(base(), { kind: 'mystery' }, 'x');
  assert.equal(next2.items.length, 2);
});
