// UNiNUS Greenhouse Fan Card — editor change logic (pure; unit-tested).
//
// The DOM layer (fan-editor.js) delegates every mutation here so the editor
// round-trip (config → edit → cleanConfig → config) is testable without a
// browser. Every returned value passes through cleanConfig, so the Lovelace
// dialog can never persist a shape the card would reject.

import { cleanConfig } from './fan-model.js';

export const SCALAR_FIELDS = Object.freeze([
  'title', 'subtitle_mode', 'subtitle_text', 'subtitle_entity', 'subtitle_attribute',
  'subtitle_unit', 'layout', 'readings_layout', 'theme',
  'show_device_details', 'lock_readings_right', 'hide_engine_info', 'auto_master_switch',
]);

export const THRESHOLD_FIELDS = Object.freeze(['temperature_on', 'temperature_off', 'humidity_on', 'humidity_off']);

export const ITEM_FIELDS = Object.freeze(['name', 'fan_entity', 'temperature_entity', 'humidity_entity']);

// Target shapes:
//   { kind: 'scalar', field }         value -> config[field]
//   { kind: 'threshold', field }      value -> config.thresholds[field]
//   { kind: 'item', index, field }    value -> config.items[index][field]
//   { kind: 'items', action, index? } add | remove | up | down
// Unknown targets are no-ops (the config is returned unchanged but cleaned).
export const applyEditorChange = (config, target, value) => {
  const draft = JSON.parse(JSON.stringify(config ?? {}));
  const t = target && typeof target === 'object' ? target : {};
  if (t.kind === 'scalar' && SCALAR_FIELDS.includes(t.field)) {
    draft[t.field] = value;
  } else if (t.kind === 'threshold' && THRESHOLD_FIELDS.includes(t.field)) {
    draft.thresholds = { ...(draft.thresholds && typeof draft.thresholds === 'object' ? draft.thresholds : {}), [t.field]: value };
  } else if (t.kind === 'item' && ITEM_FIELDS.includes(t.field)) {
    const row = Array.isArray(draft.items) ? draft.items[t.index] : null;
    if (row && typeof row === 'object') row[t.field] = value;
  } else if (t.kind === 'items') {
    const items = Array.isArray(draft.items) ? draft.items : [];
    const index = Number.isInteger(t.index) ? t.index : -1;
    if (t.action === 'add') {
      items.push({ device_id: '', name: '', fan_entity: '', temperature_entity: '', humidity_entity: '' });
    } else if (t.action === 'remove' && index >= 0 && index < items.length) {
      items.splice(index, 1);
    } else if ((t.action === 'up' || t.action === 'down') && index >= 0 && index < items.length) {
      const next = index + (t.action === 'up' ? -1 : 1);
      if (next >= 0 && next < items.length) {
        const swap = items[index];
        items[index] = items[next];
        items[next] = swap;
      }
    }
    draft.items = items;
  }
  return cleanConfig(draft);
};
