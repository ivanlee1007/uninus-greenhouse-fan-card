// UNiNUS Greenhouse Fan Card — Lovelace card editor (M2).
//
// Registered via the card's getConfigElement(), which must return an ELEMENT
// (document.createElement of this REGISTERED tag) — returning the class itself
// breaks the HA picker with "…addEventListener is not a function". Every
// mutation flows through editor-model.applyEditorChange so the
// round-trip is unit-tested; persistence is the Lovelace-standard
// `config-changed` event — the same contract the legacy card's editor used.
//
// Entity selection uses ha-entity-picker when the HA frontend provides it
// (inside the Lovelace dialog); outside HA (offline harness) the editor
// degrades to plain text inputs — same data-editor-target handling.
// Wrong-domain picks are normalized away by cleanConfig and surfaced as an
// inline warning instead of failing silently.
//
// innerHTML note: every interpolated value passes through escape(), the
// cleanConfig whitelist (entity patterns / enum fields) or numeric
// formatting before reaching the DOM — no untrusted string is injected raw.

import { cleanConfig, escape } from './fan-model.js';
import { applyEditorChange } from './editor-model.js';
import { detectEngine, matchEngineToItems, fmtEpochTime } from './engine-model.js';

const EDITOR_STYLE = `<style>
  /* The settings UI follows HA's CURRENT theme — it must NOT force its own
     palette (user directive 2026-12-28: "adopt HA's theme, don't assign your
     own background"). HA frontend theme variables inherit into this shadow
     root, so every color resolves from the active theme; the literals are
     offline-harness fallbacks only (no HA variables present there). */
  :host{display:block;min-width:0;--bg:var(--primary-background-color,#10171b);--surface:var(--card-background-color,#1c282e);--inner:var(--secondary-background-color,#142027);--text:var(--primary-text-color,#eef3f2);--muted:var(--secondary-text-color,#b8c8c5);--border:var(--divider-color,#35444b);--accent:var(--primary-color,#f4cf5a);--good:var(--success-color,#8cdbb3);--danger:var(--error-color,#ffada5);color:var(--text);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  *{box-sizing:border-box}
  button,input,select{font:inherit;color:var(--text);background:var(--inner);border:1px solid var(--border);border-radius:8px}
  button{min-height:44px;padding:7px 11px;cursor:pointer;font-weight:650}
  button:disabled{opacity:.45;cursor:not-allowed}
  button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible,ha-entity-picker:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  input,select{width:100%;min-height:44px;padding:8px 10px}
  h2,h3,p{margin:0}
  small{color:var(--muted)}
  .editor{background:var(--bg);border:1px solid var(--border);border-radius:16px;padding:16px}
  .editor h2{font-size:17px;margin-bottom:12px}
  .editor>p{color:var(--muted);margin:8px 0}
  .fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .field{min-width:0}
  .field.wide{grid-column:1/-1}
  .field label{display:block;color:var(--muted);font-size:12px;margin-bottom:4px}
  .field ha-entity-picker{display:block;min-width:0}
  .field label.details-option{display:flex;align-items:center;gap:8px;min-height:44px}
  .details-option input{width:20px;min-height:20px;flex:0 0 20px;margin:0}
  .slot{padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--surface);margin:12px 0}
  .slot-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
  .slot-actions{display:flex;gap:5px}
  .slot-actions button{min-width:40px}
  .notice{border:1px solid var(--border);border-radius:8px;padding:9px;margin:12px 0}
  .warning{color:var(--danger)}
  .engine-panel{border:1px solid var(--border);border-radius:10px;background:var(--inner);padding:10px 12px;margin:12px 0}
  .engine-panel h3{font-size:13px;margin-bottom:6px}
  .engine-panel p{font-size:12px;color:var(--muted);margin:3px 0}
  .engine-panel strong{color:var(--text)}
  .engine-panel .hit{color:var(--good)}
  .engine-panel .miss{color:var(--muted)}
  .editor-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}
  @media(max-width:450px){.fields{grid-template-columns:1fr}}
</style>`;

const SELECT_OPTIONS = {
  subtitle_mode: [['text', '文字'], ['entity', '實體']],
  layout: [['auto', '自動'], ['1', '單欄'], ['2', '雙欄']],
  readings_layout: [['split', '對分(預設)'], ['compact', '緊湊'], ['columns', '欄位']],
  theme: [['dark', '深色'], ['light', '淺色']],
};

const CHECKBOX_FIELDS = new Set(['subtitle_unit', 'show_device_details', 'lock_readings_right']);

const hasPicker = () => typeof customElements !== 'undefined' && !!customElements.get?.('ha-entity-picker');

const fieldControl = (labelText, target, value, kind) => {
  const label = `<label>${escape(labelText)}</label>`;
  if (kind === 'picker' && hasPicker()) {
    return `<div class="field"><div>${label}<ha-entity-picker data-editor-target="${escape(target)}"></ha-entity-picker></div></div>`;
  }
  if (kind === 'select') {
    const options = (SELECT_OPTIONS[target.split(':')[1]] || [])
      .map(([v, t]) => `<option value="${escape(v)}"${v === value ? ' selected' : ''}>${escape(t)}</option>`).join('');
    return `<div class="field"><div>${label}<select data-editor-target="${escape(target)}">${options}</select></div></div>`;
  }
  return `<div class="field"><div>${label}<input type="text" data-editor-target="${escape(target)}" value="${escape(value || '')}"></div></div>`;
};

export class UninusGreenhouseFanCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.config = cleanConfig({});
    this._hass = null;
    this._wired = false;
    this._warning = '';
  }

  setConfig(value) {
    this.config = cleanConfig(value);
    this.render();
  }

  set hass(value) {
    this._hass = value;
    for (const picker of this.shadowRoot.querySelectorAll('ha-entity-picker')) picker.hass = value;
    const active = this.shadowRoot.activeElement;
    if (!active || active.tagName === 'BODY') this.render();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    if (!this._wired) {
      this._wired = true;
      this.shadowRoot.addEventListener('value-changed', (e) => this.handleChange(e));
      this.shadowRoot.addEventListener('change', (e) => this.handleChange(e));
      this.shadowRoot.addEventListener('click', (e) => this.handleClick(e));
    }
    this.render();
  }

  commit(target, value) {
    const next = applyEditorChange(this.config, target, value);
    const cleaned = target.kind === 'scalar' ? next[target.field]
      : target.kind === 'threshold' ? next.thresholds?.[target.field]
      : target.kind === 'item' ? next.items?.[target.index]?.[target.field] : null;
    const raw = typeof value === 'string' ? value.trim() : value;
    this._warning = raw && !cleaned
      ? '此欄位不接受該實體(網域或格式不符),已清空——請選擇符合領域的實體。'
      : '';
    this.config = next;
    this.dispatchEvent(new CustomEvent('config-changed', { bubbles: true, composed: true, detail: { config: next } }));
    this.render();
  }

  handleChange(e) {
    const el = e.target;
    if (!el || typeof el.getAttribute !== 'function') return;
    const targetAttr = el.getAttribute('data-editor-target');
    if (el.tagName === 'HA-ENTITY-PICKER') {
      if (e.type !== 'value-changed' || !Object.prototype.hasOwnProperty.call(e.detail || {}, 'value')) return;
      const target = parseTarget(targetAttr);
      if (target) this.commit(target, typeof e.detail.value === 'string' ? e.detail.value : '');
      return;
    }
    if (e.type !== 'change' || !targetAttr) return;
    const target = parseTarget(targetAttr);
    if (!target) return;
    const value = el.type === 'checkbox' ? el.checked === true : el.value;
    this.commit(target, value);
  }

  handleClick(e) {
    const button = e.target.closest?.('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const index = Number(button.dataset.index);
    if (action === 'add') this.commit({ kind: 'items', action: 'add' }, null);
    else if (action === 'remove') this.commit({ kind: 'items', action: 'remove', index }, null);
    else if (action === 'up') this.commit({ kind: 'items', action: 'up', index }, null);
    else if (action === 'down') this.commit({ kind: 'items', action: 'down', index }, null);
  }

  renderEnginePanel() {
    const states = this._hass?.states || {};
    const engine = detectEngine(states);
    const match = matchEngineToItems(engine, this.config.items);
    if (!match.hasEngine) {
      return '<div class="engine-panel"><h3>引擎探索(唯讀指紋比對)</h3><p>未偵測到規則引擎感測器——卡片維持純顯示模式。安裝規則引擎後,動作指向本卡風扇的規則會自動被發現,無需任何綁定設定。</p></div>';
    }
    const nameOf = (item) => item.name || item.fan_entity;
    const fanRows = this.config.items.map((item) => {
      const bundle = match.fans[item.fan_entity];
      if (!bundle || !bundle.results.length) return '';
      const lines = bundle.results.map((r) => {
        const state = r.st === 'match' ? '命中' : r.st === 'no_match' ? '未命中' : '停用';
        const fired = Number.isFinite(r.a.fired_count) ? `· 已觸發 ${r.a.fired_count} 次` : '';
        const last = fmtEpochTime(r.a.last_fired);
        return `<p class="${r.st === 'match' ? 'hit' : 'miss'}">· <strong>${escape(typeof r.a.friendly_name === 'string' ? r.a.friendly_name : r.id)}</strong> ${state}${last ? ` · 最後 ${escape(last)}` : ''}${fired}</p>`;
      }).join('');
      return `<p><strong>${escape(nameOf(item))}</strong></p>${lines}`;
    }).join('');
    return `<div class="engine-panel"><h3>引擎探索(唯讀指紋比對)</h3>
      <p>規則結果 <strong>${match.resultCount}</strong> · 群組摘要 <strong>${match.summaryCount}</strong> · 動態 feed <strong>${match.feedCount}</strong> · 故障感測器 <strong>${match.faultCount}</strong></p>
      <p>指向本卡風扇:${match.matchedFanCount} 臺</p>${fanRows}</div>`;
  }

  render() {
    const c = this.config;
    const items = c.items.map((item, index) => `
      <section class="slot">
        <div class="slot-head"><strong>風扇子卡 ${index + 1}</strong>
          <div class="slot-actions">
            <button data-action="up" data-index="${index}" ${index === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
            <button data-action="down" data-index="${index}" ${index === c.items.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
            <button data-action="remove" data-index="${index}" aria-label="移除此風扇子卡">×</button>
          </div>
        </div>
        <div class="fields">
          ${fieldControl('顯示名稱', 'item:name:' + index, item.name, 'text')}
          ${fieldControl('風扇實體(fan 或 switch)', 'item:fan_entity:' + index, item.fan_entity, 'picker')}
          ${fieldControl('溫度感測器', 'item:temperature_entity:' + index, item.temperature_entity, 'picker')}
          ${fieldControl('濕度感測器', 'item:humidity_entity:' + index, item.humidity_entity, 'picker')}
        </div>
      </section>`).join('');
    const thresholds = [
      ['溫度上限(↑)', 'temperature_on'], ['溫度下限(↓)', 'temperature_off'],
      ['濕度上限(↑)', 'humidity_on'], ['濕度下限(↓)', 'humidity_off'],
    ].map(([label, key]) => fieldControl(label, 'threshold:' + key, c.thresholds?.[key] || '', 'picker')).join('');
    this.shadowRoot.innerHTML = `${EDITOR_STYLE}<div class="editor">
      <h2>溫室風扇卡片設定</h2>
      <div class="fields">
        ${fieldControl('標題', 'scalar:title', c.title, 'text')}
        ${fieldControl('副標題模式', 'scalar:subtitle_mode', c.subtitle_mode, 'select')}
        ${fieldControl('副標題文字', 'scalar:subtitle_text', c.subtitle_text, 'text')}
        ${fieldControl('副標題實體', 'scalar:subtitle_entity', c.subtitle_entity, 'picker')}
        ${fieldControl('副標題屬性', 'scalar:subtitle_attribute', c.subtitle_attribute, 'text')}
        <div class="field"><label class="details-option"><input type="checkbox" data-editor-target="scalar:subtitle_unit"${c.subtitle_unit ? ' checked' : ''}> 副標題附加單位</label></div>
        ${fieldControl('佈局', 'scalar:layout', c.layout, 'select')}
        ${fieldControl('讀值佈局', 'scalar:readings_layout', c.readings_layout, 'select')}
        ${fieldControl('主題', 'scalar:theme', c.theme, 'select')}
        <div class="field"><label class="details-option"><input type="checkbox" data-editor-target="scalar:show_device_details"${c.show_device_details ? ' checked' : ''}> 顯示裝置診斷行</label></div>
        <div class="field"><label class="details-option"><input type="checkbox" data-editor-target="scalar:lock_readings_right"${c.lock_readings_right ? ' checked' : ''}> 讀值靠右鎖定(緊湊模式)</label></div>
        <div class="field"><label class="details-option"><input type="checkbox" data-editor-target="scalar:hide_engine_info"${c.hide_engine_info ? ' checked' : ''}> 隱藏規則引擎資訊(僅手動模式隱藏)</label></div>
        ${fieldControl('auto_master 開關(決定 3:使用者選取)', 'scalar:auto_master_switch', c.auto_master_switch, 'picker')}
      </div>
      <h3 style="margin:14px 0 4px">門檻實體(決定 2:引擎 number 或 input_number 並存)</h3>
      <div class="fields">${thresholds}</div>
      <h3 style="margin:14px 0 4px">風扇子卡</h3>
      ${items || '<p style="color:var(--muted)">尚未設定風扇子卡。</p>'}
      <div class="editor-actions"><button data-action="add">＋ 新增風扇子卡</button></div>
      ${this._warning ? `<p class="notice warning">${escape(this._warning)}</p>` : ''}
      ${this.renderEnginePanel()}
    </div>`;
    for (const picker of this.shadowRoot.querySelectorAll('ha-entity-picker')) {
      picker.hass = this._hass;
      const target = parseTarget(picker.getAttribute('data-editor-target'));
      if (target) picker.value = this.readTargetValue(target);
    }
  }

  readTargetValue(target) {
    if (target.kind === 'scalar') return this.config[target.field] ?? '';
    if (target.kind === 'threshold') return this.config.thresholds?.[target.field] ?? '';
    if (target.kind === 'item') return this.config.items?.[target.index]?.[target.field] ?? '';
    return '';
  }
}

// 'scalar:title' | 'threshold:temperature_on' | 'item:fan_entity:0'
const parseTarget = (attr) => {
  if (typeof attr !== 'string') return null;
  const parts = attr.split(':');
  if (parts[0] === 'scalar' && parts.length === 2) return { kind: 'scalar', field: parts[1] };
  if (parts[0] === 'threshold' && parts.length === 2) return { kind: 'threshold', field: parts[1] };
  if (parts[0] === 'item' && parts.length === 3 && Number.isInteger(Number(parts[2]))) {
    return { kind: 'item', index: Number(parts[2]), field: parts[1] };
  }
  return null;
};
