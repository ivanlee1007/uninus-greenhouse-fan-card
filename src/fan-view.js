// UNiNUS Greenhouse Fan Card — pure view layer (M1 display).
//
// buildCardMarkup(config, hass, options) returns the full HTML string
// (style + card). No DOM access here: every helper is pure and unit-tested
// under tests/fan-view.test.js; the card element (fan-card.js) applies the
// markup and owns keyed DOM patching for live updates.
//
// Ported from the legacy card (www/uninus-greenhouse-fan-card.js v0.7.3) with
// these deliberate changes (docs/IMPLEMENTATION-PLAN.md):
//   - decision #10: the legacy "控制模式 · 條件計時中/開關回報" row is NOT
//     ported; .device-details keeps only the diagnostics reason line, with the
//     legacy 48px reserved height removed (tighter animation→buttons spacing).
//   - no integration group-status region: the card has no backend of its own;
//     engine trigger info arrives read-only via hass.states fingerprinting (M3).
//   - manual buttons render disabled until M5 wires decision 1(c) semantics
//     (enabled only while the group auto_master switch is off).
//   - threshold gauges (drag sliders) are M3; M1 shows read-only values in the
//     global strip body.
//   - legacy strings kept verbatim where they are established UI: badges
//     已開啟/已關閉/未知, reading labels 目前溫度/目前濕度, summary 臺開啟.

import {
  THRESHOLD_KEYS, escape, fanState, fmtReading, readSensor,
  subtitle, thresholdClass, thresholdViews, tileDiagnostics,
} from './fan-model.js';
import {
  collectFaults, detectEngine, engineGroupStatus, engineTileLines, faultKey,
  fmtEpochTime, matchEngineToItems,
} from './engine-model.js';

// Display CSS ported verbatim from the legacy card minus: editor (M2),
// mode-row + resume button (decision #10 / M5 semantics), and the legacy
// .device-details min-height (decision #10). The threshold gauges were
// re-ported in v1.0.2 — the M3 native-slider shortcut was a regression
// against the plan's "design vocabulary must match v0.7.3" constraint.
export const STYLES = `<style>
    :host{display:block;min-width:0;--bg:#10171b;--surface:#1c282e;--inner:#142027;--text:#eef3f2;--muted:#b8c8c5;--border:#35444b;--accent:#f4cf5a;--good:#8cdbb3;--danger:#ffada5;--gauge-green:#3e9668;--gauge-amber:#c2913c;--gauge-red:#a65751;--gauge-a:62%;--gauge-a2:68%;color:var(--text);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    :host([data-theme="light"]){--bg:#edf2ef;--surface:#fff;--inner:#e6eee9;--text:#21312e;--muted:#4f605b;--border:#c6d3cb;--accent:#155f55;--good:#16633d;--danger:#a83220;--gauge-green:#37946a;--gauge-amber:#b07d1a;--gauge-red:#c05248;--gauge-a:52%;--gauge-a2:58%}
    *{box-sizing:border-box}button{font:inherit;color:var(--text);background:var(--inner);border:1px solid var(--border);border-radius:8px;min-height:44px;padding:7px 11px;cursor:pointer;font-weight:650}button:disabled{opacity:.45;cursor:not-allowed}button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}h2,h3,p{margin:0}small{color:var(--muted)}
    .card{container-type:inline-size;min-width:0;background:radial-gradient(circle at 8% -8%,#617d8120,transparent 38%),var(--bg);border:1px solid var(--border);border-radius:22px;padding:16px;box-shadow:0 14px 35px #0003}.header>div{min-width:0}.sub{overflow-wrap:anywhere}.header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:12px}.brand{font-size:10px;letter-spacing:.18em;color:var(--accent);font-weight:800;margin-bottom:5px}.header h2{font-size:23px}.sub{font-size:12px;color:var(--muted);margin-top:4px}.summary{color:var(--accent);font-size:12px;white-space:nowrap;border:1px solid var(--border);border-radius:20px;padding:7px 10px}
    .workspace{display:flex;flex-direction:column;gap:8px;min-width:0}.global{width:100%;min-width:0;border:1px solid var(--border);border-radius:12px;background:var(--surface)}.global summary{display:flex;align-items:center;flex-wrap:nowrap;gap:8px;min-height:48px;padding:4px 10px;cursor:pointer}.limit-pair{display:flex;align-items:baseline;gap:9px;flex:1 1 135px;min-width:0}.limit-pair span{color:var(--muted)}.limit-pair b{font-size:15px;white-space:nowrap}.global-body{border-top:1px solid var(--border);padding:12px 14px;display:flex;flex-direction:column;gap:6px}.global-body p{font-size:11px}.global-body strong{color:var(--accent)}
    .mode-switch{display:flex;align-items:center;justify-content:flex-end;gap:6px;min-width:72px;min-height:44px;padding:4px 0 4px 6px;font-size:11px;flex:0 0 auto;margin-left:auto;border:0;border-radius:0;background:transparent;box-shadow:none}.limits{display:flex;flex-wrap:wrap;gap:4px 16px;flex:1 1 0;min-width:0}.mode-switch[aria-busy="true"] .switch-track{opacity:.6}.switch-track{width:30px;height:18px;border-radius:12px;background:var(--border);position:relative}.switch-track:after{content:"";position:absolute;top:3px;left:3px;width:12px;height:12px;border-radius:50%;background:var(--text)}.mode-switch[aria-checked="true"] .switch-track{background:var(--accent)}.mode-switch[aria-checked="true"] .switch-track:after{left:15px;background:var(--bg)}
    .fans{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:8px;width:100%;min-width:0}.fans>p{color:var(--muted);font-size:12px;padding:8px 2px}.layout-1 .fans{grid-template-columns:1fr}.layout-2 .fans{grid-template-columns:repeat(2,minmax(0,1fr))}
    .fan-item{display:flex;flex-direction:column;min-width:0;border:1px solid var(--border);border-radius:13px;padding:10px;background:var(--surface)}.device-title{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:26px;margin-bottom:7px}.device-title h3{font-size:15px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.badge{font-size:11px;color:var(--good);white-space:nowrap}.off .badge{color:var(--muted)}.error .badge,.unavailable{color:var(--danger)}.device-hero{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:100px}.scene{width:96px;height:96px;flex:0 0 auto;display:grid;place-items:center}.fan-machine{position:relative;width:90px;height:90px;border:7px solid #4d686d;border-radius:15px;background:radial-gradient(circle,#334851 0%,#182a31 68%);box-shadow:inset 0 0 0 3px #809496,0 5px 12px #0006}.fan-wheel{position:absolute;inset:9px;border:3px solid #806668;border-radius:50%;overflow:hidden}.rotor{position:absolute;inset:4px;animation:spin 1.2s linear infinite}.rotor svg{width:100%;height:100%;fill:#8a9499}.running .rotor svg{fill:#dc5b56}.hub{position:absolute;left:50%;top:50%;width:19px;height:19px;transform:translate(-50%,-50%);border:2px solid #abb5ba;border-radius:50%;background:radial-gradient(circle at 30% 25%,#cbd3d7,#667077 80%)}.running .hub{border-color:#f19b8b;background:radial-gradient(circle at 30% 25%,#ffc2ae,#aa393d 80%)}.off .rotor{animation-play-state:paused}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.rotor{animation:none}}
    .live-status{margin-left:auto;text-align:right;min-width:0;display:grid;justify-items:end;gap:9px}.live-line{width:100%;text-align:right}.live-line span,.live-line strong{display:block}.live-line span{color:var(--muted);font-size:11px}.live-line strong{font-size:21px}.device-details{margin:6px 0}.reason{color:var(--muted);font-size:11px;margin-top:4px;min-height:2em}.controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:auto}.controls button.selected{border-color:var(--accent);color:var(--accent)}.card-note{margin-top:10px;font-size:11px;color:var(--muted)}.status{color:var(--danger);margin:8px 0}
    @container(max-width:630px){.layout-2 .fan-item{padding:8px}.layout-2 .device-title{flex-wrap:wrap;gap:3px}.layout-2 .device-title h3{width:100%;font-size:13px}.layout-2 .device-hero{flex-direction:column;gap:4px}.layout-2 .live-status{margin:0;width:100%;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;justify-items:stretch}.layout-2 .live-line{text-align:center}.layout-2 .live-line strong{font-size:16px;white-space:nowrap}.layout-2 .live-line span{font-size:10px}.layout-2 .controls{gap:4px}.layout-2 .controls button{padding:6px 2px;font-size:11px;min-width:0;min-height:44px}.layout-2 .reason{overflow-wrap:anywhere}}@container(max-width:370px){.card{padding:13px}.header h2{font-size:17px}.global summary{gap:6px}.limit-pair{flex-basis:100%;justify-content:space-between}.limit-pair b{font-size:13px}.device-hero{gap:6px}.scene{width:80px;height:80px}.fan-machine{transform:scale(.82)}.live-line strong{font-size:17px}}@media(max-width:450px){.global-body{grid-template-columns:1fr}}
    /* Named card query stays stable through hero/field containment. Opt-in only. */
    .card{container-name:uninus-fan-card}
    .readings-right .device-hero{align-items:center}
    .readings-right .live-status{margin:0;width:max-content;flex:0 0 auto;grid-template-columns:1fr;gap:4px}
    .readings-right .scene{justify-self:center}
    .readings-right .live-line{width:100%}
    .readings-compact .device-hero{display:flex;justify-content:center;gap:20px}
    .readings-compact .live-status{justify-items:end}
    .readings-compact .live-line{text-align:right}
    .readings-split .device-hero{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0}
    .readings-split .scene{justify-self:center;max-width:100%}
    .readings-split .live-status{display:grid;justify-self:center;justify-items:center}
    .readings-split .live-line{text-align:center}
    /* B owns definite grid tracks; cqw below is each readout, never viewport/card. */
    .readings-columns .device-hero{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
    .readings-columns .scene{max-width:100%}
    .readings-columns .live-status{display:contents}
    .readings-columns .live-line{container-type:inline-size;container-name:uninus-reading-field;min-width:0;width:100%;justify-self:stretch;text-align:center}
    .readings-columns .live-line strong{font-size:clamp(13px,15cqw,36px)}
    .readings-columns .live-line:nth-child(2) strong{font-size:clamp(14px,16cqw,40px)}
    .readings-columns .live-line strong small{font-size:.55em}
    .readings-columns .live-line span{font-size:clamp(10px,6cqw,12px)}
    @container uninus-fan-card (max-width:440px){.readings-columns .device-hero{grid-template-columns:repeat(2,minmax(0,1fr));gap:0}.readings-columns .live-status{display:grid;width:100%;justify-self:stretch;justify-items:stretch}}
    @container uninus-fan-card (max-width:630px){.readings-columns.layout-2 .device-hero{grid-template-columns:repeat(2,minmax(0,1fr));gap:0}.readings-columns.layout-2 .live-status{display:grid;width:100%;justify-self:stretch;justify-items:stretch}}
    /* Approved V2: symmetric low/high numeric capsules; normal stays neutral. */
    :host{--reading-low-ink:#008044;--reading-low-bg:#e5f6eb;--reading-low-border:#78c99c;--reading-high-ink:#b12c24;--reading-high-bg:#ffe8e4;--reading-high-border:#e6a09a}
    :host([data-theme="dark"]){--reading-low-ink:#83edb0;--reading-low-bg:#123d2b;--reading-low-border:#3e9668;--reading-high-ink:#ffada5;--reading-high-bg:#4a2826;--reading-high-border:#a65751}
    .live-line strong{width:max-content;max-width:100%;margin-inline:auto;padding:3px 7px;border:1px solid transparent;border-radius:8px;white-space:nowrap;line-height:1.35}
    .live-line.threshold-low strong{background:var(--reading-low-bg);border-color:var(--reading-low-border);color:var(--reading-low-ink)}
    .live-line.threshold-low strong small{color:var(--reading-low-ink)}
    .live-line.threshold-high strong{background:var(--reading-high-bg);border-color:var(--reading-high-border);color:var(--reading-high-ink);text-decoration:none}
    .live-line.threshold-high strong small{color:var(--reading-high-ink)}
    .live-line.threshold-low strong::before{content:'↓';font-size:.7em;margin-right:4px;vertical-align:.08em;font-weight:800}
    .live-line.threshold-high strong::before{content:'↑';font-size:.7em;margin-right:4px;vertical-align:.08em;font-weight:800}
    /* Tiny fixed-two tiles retain full values/units, never clipped text. */
    @container uninus-fan-card (max-width:370px){.layout-2 .live-line strong{padding-inline:1px}.layout-2 .live-line strong::before{margin-right:2px}}@container uninus-fan-card (max-width:330px){.layout-2:not(.readings-right) .live-status{grid-template-columns:1fr;gap:4px}}
    /* Hidden diagnostics must not leave readout borders touching controls. */
    .device-hero:has(+ .controls){margin-bottom:8px}
    [data-more-info]{cursor:pointer}
    .controls button{display:inline-flex;align-items:center;justify-content:center;gap:6px}.controls .action-icon{width:16px;height:16px;flex:0 0 16px;vertical-align:middle}.controls button span{white-space:nowrap}
    /* M3 engine layer: per-fan trigger lines, D5 status, fault note, confirm bar, threshold sliders. */
    .engine-lines{margin:2px 0 4px;display:flex;flex-direction:column;gap:2px}
    .engine-line{font-size:11px;color:var(--muted);overflow-wrap:anywhere}
    .eng-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--muted);margin-right:5px;vertical-align:1px}
    .eng-dot.hit{background:var(--good)}
    .engine-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}
    .chip{font-size:10px;border:1px solid var(--border);border-radius:999px;padding:1px 7px;color:var(--muted);white-space:nowrap}
    .chip.ok{border-color:var(--good);color:var(--good)}
    .chip.no{border-color:var(--danger);color:var(--danger)}
    .chip.wn{border-color:var(--border);color:var(--muted)}
    .engine-status{font-size:11px}
    .fault-note{font-size:11px;color:var(--danger)}
    .confirm-slot:empty{display:none}
    .confirm-bar{border:1px solid var(--danger);border-radius:10px;padding:9px 12px;font-size:12px;background:var(--surface)}
    .confirm-actions{display:flex;gap:8px;margin-top:8px}
    /* Threshold gauges (ported back from legacy v0.7.3 — the M3 native-slider
       shortcut was a regression against the plan's "match v0.7.3" constraint).
       Two groups (temperature/humidity), each a tri-band risk gradient with
       draggable off/on grips + value chips. Card-only: writing happens on
       drag-release via native services (no draft/CAS storage). */
    .threshold-demo{min-width:0}
    .threshold-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .threshold-group{border:1px solid var(--border);border-radius:10px;padding:10px;background:var(--inner);min-width:0}
    .threshold-group h3{font-size:13px;margin:0 0 8px}
    .gauge-wrap{position:relative;height:56px;margin:4px 0 2px;-webkit-user-select:none;user-select:none;touch-action:none}
    .gauge{position:absolute;left:0;right:0;top:24px;height:10px;border-radius:5px;box-shadow:inset 0 1px 2px rgba(0,0,0,.25);background:color-mix(in srgb,var(--text) 8%,transparent)}
    .gchip{position:absolute;top:0;transform:translateX(var(--chip-shift,-50%));font-size:11px;font-weight:700;white-space:nowrap;padding:1px 8px;border-radius:999px;background:var(--surface);box-shadow:0 1px 3px rgba(0,0,0,.25);pointer-events:none;z-index:4;border:1px solid var(--border);transition:transform .18s cubic-bezier(.34,1.5,.64,1),box-shadow .18s;font-variant-numeric:tabular-nums}
    .gchip.off{color:var(--gauge-green)}
    .gchip.on{color:var(--gauge-red)}
    .gchip.live{transform:translateX(var(--chip-shift,-50%)) scale(1.18);font-weight:800;z-index:5}
    .gchip.off.live{box-shadow:0 3px 12px color-mix(in srgb,var(--gauge-green) 45%,transparent)}
    .gchip.on.live{box-shadow:0 3px 12px color-mix(in srgb,var(--gauge-red) 45%,transparent)}
    .grip{position:absolute;top:7px;width:28px;height:44px;margin-left:-14px;z-index:3;touch-action:none;background:transparent;border:0;box-shadow:none;cursor:default;padding:0;min-height:0}
    .grip:before{content:"";position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:8px;height:32px;border-radius:4px;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)}
    .grip.off:before{background:var(--gauge-green)}
    .grip.on:before{background:var(--gauge-red)}
    .grip:after{content:"";position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:2px;height:12px;border-radius:1px;background:rgba(255,255,255,.85);pointer-events:none}
    .grip.draggable{cursor:grab}
    .grip.draggable:active{cursor:grabbing}
    .grip.draggable:active:before{filter:brightness(1.12)}
    .grip.draggable:focus-visible:before{outline:2px solid var(--accent);outline-offset:2px}
    .grip[aria-disabled="true"]:before,.grip[aria-disabled="true"]:after{opacity:.55}
    .g-edge{position:absolute;top:40px;left:0;font-size:10px;color:var(--muted);font-variant-numeric:tabular-nums}
    .g-edge.max{left:auto;right:0}
    .zone-legend{font-size:11px;color:var(--muted);margin:2px 0 0}
    .zone-legend i{display:inline-block;width:9px;height:9px;border-radius:3px;margin:0 4px 0 10px;vertical-align:-1px}
    .zone-legend i:first-child{margin-left:0}
    .zone-legend .zg{background:var(--gauge-green)}
    .zone-legend .za{background:var(--gauge-amber)}
    .zone-legend .zr{background:var(--gauge-red)}
    .help{font-size:11px;color:var(--muted);margin-top:6px}
    @media(max-width:450px){.threshold-grid{grid-template-columns:1fr}}
    /* M5 fault banner + acknowledged capsule + faulted tiles (plan §8, decisions #8/#10). */
    .fault-slot:empty{display:none}
    .fault-banner{border:1px solid var(--danger);border-left:4px solid var(--danger);border-radius:12px;background:var(--surface);padding:10px 12px}
    .b-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .b-title{font-size:14px;font-weight:800;color:var(--danger)}
    .b-chip{font-size:10px;font-weight:700;color:var(--danger);border:1px solid var(--danger);border-radius:999px;padding:1px 8px}
    .b-ack{margin-left:auto;min-height:32px;padding:4px 12px;font-size:12px;border-color:var(--danger);color:var(--danger);background:transparent}
    .b-body p{font-size:12px;margin-top:6px;overflow-wrap:anywhere}
    .b-src{font-size:10px;color:var(--muted);margin-top:6px}
    .fault-capsule{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--danger);border-radius:999px;background:var(--surface);color:var(--danger);font-size:11px;font-weight:700;padding:4px 12px;cursor:pointer}
    .faulted{border-color:var(--danger);box-shadow:0 0 0 1px var(--danger)}
    .faulted .badge{color:var(--danger);font-weight:700}
    .faulted .reason{color:var(--danger)}
  </style>`;

const ICON_ON = '<svg class="action-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m8 5 11 7-11 7Z"/></svg>';
const ICON_OFF = '<svg class="action-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';

// Legacy rotor markup, verbatim. sceneAttrs carries the optional more-info hook.
const machine = (sceneAttrs) => `<div class="scene" aria-hidden="true"${sceneAttrs}><div class="fan-machine"><div class="fan-wheel"><div class="rotor"><svg viewBox="0 0 100 100"><g><path d="M48 48 C15 50 9 23 28 13 C43 6 58 21 48 48Z"/><path d="M48 48 C15 50 9 23 28 13 C43 6 58 21 48 48Z" transform="rotate(90 50 50)"/><path d="M48 48 C15 50 9 23 28 13 C43 6 58 21 48 48Z" transform="rotate(180 50 50)"/><path d="M48 48 C15 50 9 23 28 13 C43 6 58 21 48 48Z" transform="rotate(270 50 50)"/></g></svg></div><div class="hub"></div></div></div></div>`;

export const fmtLimit = (value) => (Number.isFinite(value) ? value.toFixed(1) : '—');

const hasEntity = (hass, id) => !!id && !!hass?.states?.[id];

const moreInfoAttr = (hass, id) => (hasEntity(hass, id) ? ` data-more-info="${escape(id)}"` : '');

// --- Threshold gauge geometry (ported from legacy v0.7.3) ------------------
// Card-only adaptation: the scale derives from the bound threshold entities'
// min/max (falling back to the legacy fixed ranges), so a drag always lands
// inside the entity's valid range. Values are read live from entities; the
// write happens on drag-release (fan-card.js) — there is no draft layer.
export const gaugePct = (sc, value) => (Number.isFinite(value)
  ? Math.max(0, Math.min(100, ((value - sc.min) / (sc.max - sc.min)) * 100))
  : 0);

export const thresholdScale = (metric, hass, config) => {
  // Card-only: the gauge scale IS the bound entities' valid range, so every
  // drag position maps to a value the entity accepts (a fixed legacy range
  // would let drags land outside the entity and fail the write). Falls back
  // to the legacy fixed ranges when an entity declares no min/max.
  const fallbackMax = metric === 'temperature' ? 50 : 100;
  let min = null;
  let max = null;
  for (const side of ['on', 'off']) {
    const ent = config?.thresholds?.[`${metric}_${side}`];
    const st = ent ? hass?.states?.[ent] : null;
    const attrs = st?.attributes || {};
    const lo = Number(attrs.min);
    const hi = Number(attrs.max);
    if (Number.isFinite(lo)) min = min === null ? lo : Math.min(min, lo);
    if (Number.isFinite(hi)) max = max === null ? hi : Math.max(max, hi);
  }
  if (min === null) min = 0;
  if (max === null) max = fallbackMax;
  if (max <= min) max = min + fallbackMax;
  return { min, max };
};

export const bandGradient = (sc, off, on) => {
  const po = gaugePct(sc, off).toFixed(2);
  const pc = gaugePct(sc, on).toFixed(2);
  const g = 'color-mix(in srgb,var(--gauge-green) var(--gauge-a),transparent)';
  const a = 'color-mix(in srgb,var(--gauge-amber) var(--gauge-a2),transparent)';
  const r = 'color-mix(in srgb,var(--gauge-red) var(--gauge-a),transparent)';
  return `linear-gradient(90deg,${g} 0%,${g} ${po}%,${a} ${po}%,${a} ${pc}%,${r} ${pc}%,${r} 100%)`;
};

// One threshold group (temperature or humidity): gauge band + off/on grips +
// value chips + min/max edges. Values and positions are applied post-render
// by the card element (positionGauges) because chip placement needs measuring.
const thresholdGroup = (metric, name, unit, config) => {
  const onEnt = config.thresholds?.[`${metric}_on`] || '';
  const offEnt = config.thresholds?.[`${metric}_off`] || '';
  const editable = !!(onEnt || offEnt);
  const grip = (side) => {
    const ent = side === 'on' ? onEnt : offEnt;
    const label = side === 'on' ? '啟動上限' : '停止下限';
    const ok = editable && !!ent;
    return `<div class="grip ${side}${ok ? ' draggable' : ''}" data-grip="${metric}:${side}" data-entity="${escape(ent)}" role="slider" tabindex="${ok ? 0 : -1}" aria-label="${escape(name + label)}"${ok ? '' : ' aria-disabled="true"'}></div>`;
  };
  const chip = (side) => `<span class="gchip ${side}" data-chip="${metric}:${side}">—</span>`;
  return `<section class="threshold-group" data-group="${metric}">
      <h3>${escape(name)}控制門檻（${escape(unit)}）</h3>
      <div class="gauge-wrap" data-wrap="${metric}">
        <div class="gauge" data-band="${metric}"></div>
        ${chip('off')}${chip('on')}${grip('off')}${grip('on')}
        <span class="g-edge" data-edge-min="${metric}"></span>
        <span class="g-edge max" data-edge-max="${metric}"></span>
      </div>
      <p class="help">${escape(name)}：超過上限可啟動；降至下限才允許停止。</p>
    </section>`;
};

const globalStrip = (config, hass, thresholds, autoMode, expanded, engineStatus, hideEngineInfo) => {
  const tOn = fmtLimit(thresholds.temperature_on);
  const tOff = fmtLimit(thresholds.temperature_off);
  const hOn = fmtLimit(thresholds.humidity_on);
  const hOff = fmtLimit(thresholds.humidity_off);
  const switchBound = !!config.auto_master_switch;
  // M3: the switch is live — turning OFF requires the in-card confirmation
  // (rollup-causal precedent); turning ON applies directly.
  const switchMarkup = switchBound
    ? `<button class="mode-switch" data-control-mode="${autoMode ? 'manual' : 'auto'}" role="switch" aria-label="全域自動控制" aria-checked="${autoMode}" title="${autoMode ? '點擊切換為手動(需確認)' : '點擊切換為自動'}"><span>${autoMode ? '自動' : '手動'}</span><span class="switch-track" aria-hidden="true"></span></button>`
    : '';
  const statusRow = engineStatus.hasSummaries && !hideEngineInfo
    ? `<p class="engine-status">引擎驅動(D5):<strong>${engineStatus.actuationOn ? '開' : '關'}</strong> · 群組命中 <strong>${engineStatus.matched}/${engineStatus.enabledCount}</strong></p>`
    : '';
  const faultNote = engineStatus.faultTotal > 0 && !hideEngineInfo
    ? `<p class="fault-note">結構故障 ${engineStatus.faultTotal} 項 — 至規則引擎檢查懸空參照</p>`
    : '';
  // v1.0.2: threshold gauges (re-ported from v0.7.3) replace the M3 native
  // range sliders. Write path: drag-release → number/input_number.set_value.
  const body = `<div class="global-body">`
    + `<div class="threshold-demo"><div class="threshold-grid">`
    + thresholdGroup('temperature', '溫度', '°C', config)
    + thresholdGroup('humidity', '濕度', '%', config)
    + `</div>`
    + `<p class="zone-legend">色帶：<i class="zg"></i>低於停止下限<i class="za"></i>遲滯區（維持）<i class="zr"></i>高於啟動上限（需啟動）</p>`
    + `</div>`
    + statusRow + faultNote
    + `</div>`;
  return `<details class="global"${expanded ? ' open' : ''}><summary aria-label="全域溫濕度上下限,展開或收折"><span class="limits"><span class="limit-pair"><span>溫度 ↑／↓</span><b>${escape(tOn)} / ${escape(tOff)} °C</b></span><span class="limit-pair"><span>濕度 ↑／↓</span><b>${escape(hOn)} / ${escape(hOff)} %</b></span></span>${switchMarkup}</summary>${body}</details>`;
};

const fanTile = (item, index, hass, thresholds, autoMode, showDetails, engineBundle, fault, manualState, hideEngineInfo) => {
  const fan = hasEntity(hass, item.fan_entity) ? hass.states[item.fan_entity] : null;
  const fs = fanState(fan);
  const on = fs === 'on';
  const unknown = fs === null || fs === 'unknown';
  const label = item.name || item.fan_entity || `風扇 ${index + 1}`;
  const temp = readSensor(hass?.states?.[item.temperature_entity], 'temperature');
  const hum = readSensor(hass?.states?.[item.humidity_entity], 'humidity');
  const tempClass = !Number.isFinite(temp) ? 'unavailable'
    : thresholdClass(temp, thresholds.temperature_on, thresholds.temperature_off) === 'high' && autoMode ? 'threshold-high'
    : thresholdClass(temp, thresholds.temperature_on, thresholds.temperature_off) === 'low' && autoMode ? 'threshold-low' : '';
  const humClass = !Number.isFinite(hum) ? 'unavailable'
    : thresholdClass(hum, thresholds.humidity_on, thresholds.humidity_off) === 'high' && autoMode ? 'threshold-high'
    : thresholdClass(hum, thresholds.humidity_on, thresholds.humidity_off) === 'low' && autoMode ? 'threshold-low' : '';
  const reason = tileDiagnostics(item, hass);
  // M5 decision 1(c): the manual buttons act ONLY while the group runs
  // manual (auto_master off). No switch bound = card-only mode → act;
  // unknown switch state → fail closed.
  const btnAttrs = manualState === 'act'
    ? ''
    : ` disabled title="${manualState === 'unknown' ? '自動控制開關狀態無法使用' : '自動模式下停用(引擎控制中)'}"`;
  const controls = `<div class="controls"><button data-fan="${escape(item.fan_entity)}" data-mode="on"${on ? ' class="selected"' : ''}${btnAttrs}>${ICON_ON}<span>開啟</span></button><button data-fan="${escape(item.fan_entity)}" data-mode="off"${!unknown && !on ? ' class="selected"' : ''}${btnAttrs}>${ICON_OFF}<span>關閉</span></button></div>`;
  // M5 fault display (plan §8): badge 故障 + red border + reason line;
  // the rotor animation still faithfully reflects the entity state.
  const faulted = !!fault;
  const stateClass = unknown ? 'off error' : on ? 'running' : 'off';
  const itemClass = faulted ? `${stateClass} faulted` : stateClass;
  const badge = fault ? '● 故障' : unknown ? '● 未知' : on ? '● 已開啟' : '● 已關閉';
  const reasonText = fault
    ? `${fmtEpochTime(fault.ts)} 引擎命令${fault.kind === 'on' ? '開啟' : '關閉'}後狀態未達轉 · 記錄未確認`
    : reason;
  const details = showDetails ? `<div class="device-details"><p class="reason" title="${escape(reasonText)}">${escape(reasonText)}</p></div>` : '';
  const key = escape(JSON.stringify([item.device_id || item.fan_entity, index]));
  // M3 engine trigger lines (plan M3: 成立規則、最後觸發、觸發次數、條件現值標籤)。
  // Rendered independently of show_device_details — this is the engine
  // integration, not legacy diagnostics.
  const engineLines = !hideEngineInfo && engineBundle ? engineTileLines(engineBundle) : [];
  const engineMarkup = engineLines.length
    ? `<div class="engine-lines">${engineLines.map((line) => {
        const statusText = line.status === 'hit' ? '命中' : line.status === 'miss' ? '未命中' : '停用';
        const chips = line.chips.length
          ? `<span class="engine-chips">${line.chips.map((c) => `<span class="chip ${c.cls}" title="${escape(c.k)}">${escape(c.txt)}</span>`).join('')}</span>`
          : '';
        return `<p class="engine-line" title="${escape(line.id)}"><span class="eng-dot ${line.status}"></span>${escape(line.name)} ${statusText}${line.last ? ` · 最後 ${escape(line.last)}` : ''} · ${line.count} 次${chips}</p>`;
      }).join('')}</div>`
    : '';
  return `<article class="fan-item ${itemClass}" data-key="${key}"><header class="device-title"><h3 title="${escape(label)}">${escape(label)}</h3><span class="badge">${badge}</span></header><div class="device-hero">${machine(moreInfoAttr(hass, item.fan_entity))}<div class="live-status"><div class="live-line${tempClass ? ` ${tempClass}` : ''}"${moreInfoAttr(hass, item.temperature_entity)} title="${escape(item.temperature_entity || '')}"><span>目前溫度</span><strong>${fmtReading(temp)}<small> °C</small></strong></div><div class="live-line${humClass ? ` ${humClass}` : ''}"${moreInfoAttr(hass, item.humidity_entity)} title="${escape(item.humidity_entity || '')}"><span>目前濕度</span><strong>${fmtReading(hum)}<small> %</small></strong></div></div></div>${details}${engineMarkup}${controls}</article>`;
};

export const buildCardMarkup = (config, hass, options = {}) => {
  const thresholds = thresholdViews(config, hass);
  const switchState = config.auto_master_switch ? hass?.states?.[config.auto_master_switch]?.state : undefined;
  // No switch bound = display-only group; treat as auto for reading styling
  // (legacy contract: threshold styling only while the group runs automatic).
  const autoMode = !config.auto_master_switch || switchState === 'on';
  // hide_engine_info (user decision 2026-12-28): hide the rule-engine info
  // (per-fan trigger lines + condition chips, the D5 status row, the structural
  // -fault note) only while the group runs MANUAL (auto_master off). Auto mode
  // always shows it - the engine is driving then, so the info is actionable.
  // The M5 fault banner / faulted tiles are safety info and stay regardless.
  const hideEngineInfo = !!config.hide_engine_info && !autoMode;
  const items = Array.isArray(config.items) ? config.items : [];
  const count = items.filter((item) => hass?.states?.[item.fan_entity]?.state === 'on').length;
  const sub = subtitle(config, hass);
  // M3 engine layer (decision #4): read-only fingerprint detection every
  // render — no engine commands, and an absent engine degrades to pure display.
  const engine = detectEngine(hass?.states || {});
  const match = matchEngineToItems(engine, items);
  const engineStatus = engineGroupStatus(match);
  const stripVisible = !!config.auto_master_switch || engineStatus.hasSummaries
    || THRESHOLD_KEYS.some((key) => !!config.thresholds?.[key]);
  const cardClass = `card layout-${config.layout}${config.lock_readings_right ? ' readings-right readings-' + config.readings_layout : ''}`;
  // M5 faults (plan §8): the card element supplies the computation (shared
  // with the ack handlers); computed here when absent (tests, first paint).
  const faults = options.faults || collectFaults(engine, match, items, hass, options.now ?? Date.now() / 1000);
  const acked = new Set(Array.isArray(options.ackedFaults) ? options.ackedFaults : []);
  const nameOfFan = (fanId) => {
    const it = items.find((x) => x && x.fan_entity === fanId);
    return (it && it.name) || fanId;
  };
  const fanFaultLines = (faults.fanFaults || []).map((f) => {
    const fanStateNow = hass?.states?.[f.fan]?.state;
    const stayed = fanStateNow === (f.kind === 'on' ? 'off' : 'on')
      ? (f.kind === 'on' ? '關' : '開') : '狀態無法使用';
    return {
      key: faultKey(f),
      label: nameOfFan(f.fan),
      html: `<strong>${escape(nameOfFan(f.fan))}</strong> ${escape(fmtEpochTime(f.ts))} 引擎命令${f.kind === 'on' ? '開啟' : '關閉'}後,狀態停留在「${stayed}」(引擎記錄未確認)。請檢查馬達、繼電器與電源。`,
    };
  });
  const structuralLines = (faults.structuralFaults || []).map((s) => ({
    key: s.key,
    label: s.name,
    html: `群組「${escape(s.name)}」結構故障 ${s.count} 項 — 至規則引擎檢查懸空參照。`,
  }));
  const allLines = [...fanFaultLines, ...structuralLines];
  const unacked = allLines.filter((l) => !acked.has(l.key));
  const ackedLines = allLines.filter((l) => acked.has(l.key));
  let faultInner = '';
  if (unacked.length) {
    faultInner = `<div class="fault-banner" role="alert"><div class="b-head"><span class="b-title">風扇故障</span><span class="b-chip">${(faults.fanFaults || []).length ? '引擎記錄未確認' : '結構故障'}</span><button class="b-ack" data-ack="1">已知悉</button></div><div class="b-body">${unacked.map((l) => `<p>${l.html}</p>`).join('')}</div><p class="b-src">資料來源:引擎動態 feed 與故障感測器(唯讀指紋比對)</p></div>`;
  } else if (ackedLines.length) {
    faultInner = `<button class="fault-capsule" data-ack-open="1" role="button" tabindex="0" aria-label="故障已知悉,點擊展開橫幅">● 風扇故障 · ${escape(ackedLines.map((l) => l.label).join(' · '))} · 已知悉 · 點擊展開 ▸</button>`;
  }
  // M5 decision 1(c): manual-button gating. No switch → card-only mode acts;
  // switch off → manual mode acts; switch on → engine drives, buttons disable;
  // unknown switch state → fail closed.
  const manualState = !config.auto_master_switch ? 'act'
    : switchState === 'off' ? 'act' : switchState === 'on' ? 'auto' : 'unknown';
  const faultByFan = {};
  for (const f of faults.fanFaults || []) if (!faultByFan[f.fan]) faultByFan[f.fan] = f;
  const tiles = items.map((item, index) => fanTile(item, index, hass, thresholds, autoMode, config.show_device_details, match.fans[item.fan_entity], faultByFan[item.fan_entity] || null, manualState, hideEngineInfo)).join('')
    || '<p>尚未設定風扇子卡。</p>';
  // M3: turning the group auto_master OFF requires in-card confirmation
  // (rollup-causal precedent) — the bar lives in a stable patch region.
  const confirmBar = options.confirmOff
    ? `<div class="confirm-bar" role="alert">關閉自動控制?引擎將只記錄、不驅動風扇。<div class="confirm-actions"><button data-confirm="off">確認關閉</button><button data-confirm="cancel">取消</button></div></div>`
    : '';
  return STYLES + `<section class="${cardClass}"><div class="fault-slot">${faultInner}</div><header class="header"><div><div class="brand">UNiNUS / GREENHOUSE</div><h2>${escape(config.title)}</h2>${sub ? `<p class="sub">${escape(sub)}</p>` : ''}</div><span class="summary">● ${count} / ${items.length} 臺開啟</span></header><div class="workspace">${stripVisible ? globalStrip(config, hass, thresholds, autoMode, !!options.expanded, engineStatus, hideEngineInfo) : ''}<div class="confirm-slot">${confirmBar}</div><div class="fans">${tiles}</div></div><p class="card-note">動畫依開關回報</p></section>`;
};
