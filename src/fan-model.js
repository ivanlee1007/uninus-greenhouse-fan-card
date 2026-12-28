// UNiNUS Greenhouse Fan Card — pure model (no DOM / no Home Assistant imports).
//
// Config cleaning, sensor reading validation, threshold classification,
// subtitle resolution and tile diagnostics shared by the card and (from M2)
// the editor. Every function here is unit-tested under tests/.
//
// Design anchors (docs/IMPLEMENTATION-PLAN.md):
//   - decision #2: thresholds are entities (engine-exported `number` or user
//     `input_number`); the card only ever reads/writes an entity, never a value.
//   - decision #3: the auto_master switch is a user-picked `switch` entity.
//   - decision #4: engine trigger info arrives read-only via `hass.states`
//     fingerprinting (M3) — nothing here calls the engine over WebSocket.
//   - decision #10: the legacy "控制模式 · 條件計時中/開關回報" row is NOT
//     ported; the details block keeps only the diagnostics reason line.

export const CARD_TYPE = 'custom:uninus-greenhouse-fan-card';

// Entity id shapes (same regexes the legacy integration enforced).
export const DEVICE_RE = /^(?:fan|switch)\.[a-z0-9_]+$/;
export const SENSOR_RE = /^sensor\.[a-z0-9_]+$/;
export const THRESHOLD_RE = /^(?:number|input_number)\.[a-z0-9_]+$/;
export const SWITCH_RE = /^switch\.[a-z0-9_]+$/;

export const UNITS = { temperature: '°C', humidity: '%' };

// States that mean "no reading" — never a value, never a verdict.
export const NO_READING = new Set(['', 'unknown', 'unavailable', 'none', null]);

export const THRESHOLD_KEYS = ['temperature_on', 'temperature_off', 'humidity_on', 'humidity_off'];

export const escape = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const str = (value, fallback = '') => (typeof value === 'string' ? value : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const entityId = (value, re) => (typeof value === 'string' && re.test(value) ? value : '');

const cleanItem = (value) => {
  const row = value && typeof value === 'object' ? value : {};
  return {
    device_id: str(row.device_id),
    name: str(row.name),
    fan_entity: entityId(row.fan_entity, DEVICE_RE),
    temperature_entity: entityId(row.temperature_entity, SENSOR_RE),
    humidity_entity: entityId(row.humidity_entity, SENSOR_RE),
  };
};

export const cleanConfig = (value) => {
  const v = value && typeof value === 'object' ? value : {};
  const thresholds = v.thresholds && typeof v.thresholds === 'object' ? v.thresholds : {};
  const titleSource = str(v.title).trim() || str(v.name).trim();
  return {
    type: CARD_TYPE,
    title: titleSource || '溫室風扇',
    subtitle_mode: v.subtitle_mode === 'entity' ? 'entity' : 'text',
    subtitle_text: str(v.subtitle_text, '各區獨立感測 · 同群組共用門檻'),
    subtitle_entity: str(v.subtitle_entity),
    subtitle_attribute: str(v.subtitle_attribute),
    subtitle_unit: bool(v.subtitle_unit, true),
    layout: ['1', '2'].includes(String(v.layout)) ? String(v.layout) : 'auto',
    readings_layout: ['compact', 'columns', 'split'].includes(v.readings_layout) ? v.readings_layout : 'split',
    theme: v.theme === 'light' ? 'light' : 'dark',
    show_device_details: bool(v.show_device_details, true),
    lock_readings_right: bool(v.lock_readings_right, false),
    hide_engine_info: bool(v.hide_engine_info, false),
    items: Array.isArray(v.items) ? v.items.map(cleanItem) : [],
    thresholds: Object.fromEntries(THRESHOLD_KEYS.map((key) => [key, entityId(thresholds[key], THRESHOLD_RE)])),
    auto_master_switch: entityId(v.auto_master_switch, SWITCH_RE),
  };
};

// Finite numeric reading from a sensor entity, or NaN. Mirrors the legacy
// integration's compatible_sensor/safe_reading: domain, declared unit and
// device class (when present) all have to agree before the value is trusted.
export const readSensor = (stateObj, kind) => {
  if (!stateObj || typeof stateObj !== 'object') return NaN;
  const id = stateObj.entity_id;
  if (typeof id !== 'string' || !id.startsWith('sensor.')) return NaN;
  const attrs = stateObj.attributes && typeof stateObj.attributes === 'object' ? stateObj.attributes : {};
  if (attrs.unit_of_measurement !== UNITS[kind]) return NaN;
  const deviceClass = attrs.device_class;
  if (deviceClass !== undefined && deviceClass !== null && deviceClass !== kind) return NaN;
  const raw = stateObj.state;
  if (typeof raw !== 'string') return NaN;
  const trimmed = raw.trim();
  if (NO_READING.has(trimmed.toLowerCase()) || trimmed === '') return NaN;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : NaN;
};

// Generic numeric entity read (threshold entities live on `number` /
// `input_number`, not `sensor`). Finite value or NaN.
export const readNumberEntity = (stateObj) => {
  if (!stateObj || typeof stateObj !== 'object') return NaN;
  const raw = stateObj.state;
  if (typeof raw !== 'string') return NaN;
  const trimmed = raw.trim();
  if (NO_READING.has(trimmed.toLowerCase()) || trimmed === '') return NaN;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : NaN;
};

export const thresholdViews = (config, hass) =>
  Object.fromEntries(THRESHOLD_KEYS.map((key) => {
    const id = config?.thresholds?.[key];
    return [key, id && hass ? readNumberEntity(hass.states?.[id]) : NaN];
  }));

// Reading styling (legacy contract: strict `>` on-threshold / `<` off-threshold).
export const thresholdClass = (value, on, off) => {
  if (!Number.isFinite(value) || !Number.isFinite(on) || !Number.isFinite(off)) return 'normal';
  if (value > on) return 'high';
  if (value < off) return 'low';
  return 'normal';
};

export const fanState = (stateObj) => {
  if (!stateObj || typeof stateObj !== 'object') return null;
  const s = stateObj.state;
  if (s === 'on' || s === 'off') return s;
  if (s === 'unknown' || s === 'unavailable') return 'unknown';
  return null;
};

export const fmtReading = (value) => (Number.isFinite(value) ? value.toFixed(1) : '—');

// Subtitle resolution (ported from the legacy card: text or one entity with
// optional attribute, unit append, unknown-guards and 256-char truncation).
export const subtitle = (config, hass) => {
  if (config.subtitle_mode !== 'entity') return config.subtitle_text;
  if (!config.subtitle_entity) return '';
  const entity = hass?.states?.[config.subtitle_entity];
  if (!entity) return '—';
  const attribute = config.subtitle_attribute;
  let value;
  try {
    value = attribute ? entity.attributes?.[attribute] : entity.state;
  } catch {
    return '—';
  }
  if (value === null || value === undefined || value === 'unknown' || value === 'unavailable' || value === '' ||
      (typeof value === 'number' && !Number.isFinite(value))) return '—';
  if (!['string', 'number', 'boolean', 'object'].includes(typeof value)) return '—';
  let content = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (typeof content !== 'string') return '—';
  const unit = entity.attributes?.unit_of_measurement;
  if (!attribute && config.subtitle_unit && ['string', 'number', 'boolean'].includes(typeof value) &&
      typeof unit === 'string' && unit) content += ' ' + unit;
  return content.length > 256 ? content.slice(0, 255) + '…' : content;
};

// Diagnostics reason line (decision #10: the details block keeps ONLY this
// line). Empty string = healthy; anything else explains why a tile shows no
// trustworthy reading. Fail-closed wording — never guess a value.
export const tileDiagnostics = (item, hass) => {
  const fan = item.fan_entity ? hass?.states?.[item.fan_entity] : null;
  if (!item.fan_entity || !fan) return '風扇實體未綁定或不存在';
  const fs = fan.state;
  if (fs !== 'on' && fs !== 'off') return '風扇狀態無法使用';
  const hasTemperature = !!item.temperature_entity;
  const hasHumidity = !!item.humidity_entity;
  if (hasTemperature !== hasHumidity) return '感測器配對不完整(須成對綁定)';
  if (hasTemperature) {
    const t = readSensor(hass?.states?.[item.temperature_entity], 'temperature');
    const h = readSensor(hass?.states?.[item.humidity_entity], 'humidity');
    if (!Number.isFinite(t) || !Number.isFinite(h)) return '感測值無法使用';
    return '';
  }
  return '手動裝置 · 無自動感測';
};

// --- Native write mapping (plan §3.2: every write goes through a plain HA
// service — never an engine backend command). Returns null for entities the
// card must not write; callers treat null as "refuse silently".

// Threshold entities live on `number` (engine-exported) or `input_number`
// (user helper) — decision #2 treats both as one readable/writable value.
export const thresholdService = (entityId) => {
  if (typeof entityId !== 'string') return null;
  if (entityId.startsWith('number.')) return { domain: 'number', service: 'set_value', entity_id: entityId };
  if (entityId.startsWith('input_number.')) return { domain: 'input_number', service: 'set_value', entity_id: entityId };
  return null;
};

export const switchService = (entityId, on) => {
  if (typeof entityId !== 'string' || !entityId.startsWith('switch.')) return null;
  return { domain: 'switch', service: on ? 'turn_on' : 'turn_off', entity_id: entityId };
};

export const fanService = (entityId, on) => {
  if (typeof entityId !== 'string') return null;
  if (entityId.startsWith('fan.')) return { domain: 'fan', service: on ? 'turn_on' : 'turn_off', entity_id: entityId };
  if (entityId.startsWith('switch.')) return { domain: 'switch', service: on ? 'turn_on' : 'turn_off', entity_id: entityId };
  return null;
};

// Range bounds for a numeric entity, fail-safe defaults when attributes lie.
export const numberBounds = (stateObj) => {
  const a = (stateObj && stateObj.attributes) || {};
  const min = Number(a.min);
  const max = Number(a.max);
  const step = Number(a.step);
  return {
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) && max > (Number.isFinite(min) ? min : 0) ? max : 100,
    step: Number.isFinite(step) && step > 0 ? step : 0.1,
  };
};
