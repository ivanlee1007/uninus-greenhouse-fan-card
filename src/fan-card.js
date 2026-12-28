// UNiNUS Greenhouse Fan Card — display card.
//
// innerHTML note: every interpolated value passes through escape(), the
// entity-pattern whitelists in fan-model.js (cleanConfig), or numeric
// formatting (fmtReading) before reaching the DOM — same contract the legacy
// card shipped under; no untrusted string is ever injected raw.
//
// M0 shell: proves the pipeline (registration → setConfig cleaning → set
// hass → render). The full display layer (animation, reading capsules,
// layouts, subtitle, more-info, keyed DOM patching) lands in M1 and replaces
// render()/STYLE below; the model layer (fan-model.js) is already final.

import { cleanConfig, escape, fanState, fmtReading, readSensor, subtitle, thresholdClass, thresholdViews } from './fan-model.js';

const STYLE = `
:host{display:block;min-width:0;--bg:#10171b;--surface:#1c282e;--text:#eef3f2;--muted:#b8c8c5;--border:#35444b;--accent:#f4cf5a;color:var(--text);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft JhengHei",sans-serif}
:host([data-theme="light"]){--bg:#edf2ef;--surface:#fff;--text:#21312e;--muted:#4f605b;--border:#c6d3cb;--accent:#155f55}
.card{background:var(--bg);border:1px solid var(--border);border-radius:22px;padding:16px}
.brand{font-size:10px;letter-spacing:.18em;color:var(--accent);font-weight:800;margin-bottom:5px}
h2{font-size:23px;margin:0}
.sub{font-size:12px;color:var(--muted);margin-top:4px}
ul{margin:12px 0 0;padding:0;list-style:none}
li{border:1px solid var(--border);border-radius:10px;background:var(--surface);padding:8px 10px;margin-top:6px;font-size:12px}
small{color:var(--muted)}
`;

export class UninusGreenhouseFanCard extends HTMLElement {
  static get buildVersion() {
    return typeof __CARD_VERSION__ !== 'undefined' ? __CARD_VERSION__ : '0.0.0-dev';
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.config = null;
    this._hass = null;
  }

  setConfig(value) {
    const next = cleanConfig(value);
    if (this.config && JSON.stringify(this.config) === JSON.stringify(next)) return;
    this.config = next;
    this.render();
  }

  set hass(value) {
    this._hass = value;
    this.render();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this.render();
  }

  render() {
    if (!this.config) {
      this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="card"><p>尚未設定風扇子卡。</p></div>`;
      return;
    }
    const config = this.config;
    this.setAttribute('data-theme', config.theme);
    const thresholds = thresholdViews(config, this._hass);
    const rows = config.items.map((item) => {
      const fs = fanState(this._hass?.states?.[item.fan_entity]);
      const t = readSensor(this._hass?.states?.[item.temperature_entity], 'temperature');
      const h = readSensor(this._hass?.states?.[item.humidity_entity], 'humidity');
      const tempClass = thresholdClass(t, thresholds.temperature_on, thresholds.temperature_off);
      const humClass = thresholdClass(h, thresholds.humidity_on, thresholds.humidity_off);
      return `<li><b>${escape(item.name || item.fan_entity || '未命名')}</b> · ${fs ?? '—'} ·
        <span class="${tempClass}">${fmtReading(t)} °C</span> · <span class="${humClass}">${fmtReading(h)} %</span></li>`;
    }).join('');
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
<div class="card">
  <div class="brand">UNiNUS GREENHOUSE</div>
  <h2>${escape(config.title)}</h2>
  <p class="sub">${escape(subtitle(config, this._hass))}</p>
  <ul>${rows || '<li>尚未設定風扇子卡。</li>'}</ul>
  <small>v${UninusGreenhouseFanCard.buildVersion}</small>
</div>`;
  }
}
