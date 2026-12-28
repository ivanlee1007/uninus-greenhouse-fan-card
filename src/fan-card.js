// UNiNUS Greenhouse Fan Card — display card element (M1).
//
// innerHTML note: every interpolated value passes through escape(), the
// entity-pattern whitelists in fan-model.js (cleanConfig), or numeric
// formatting (fmtReading/fmtLimit) before reaching the DOM — same contract
// the legacy card shipped under; no untrusted string is ever injected raw.
//
// Live updates use the legacy keyed-DOM patch (patchLive): fan articles carry
// data-key and control buttons carry data-mode, so rotor animations, focus
// and pointer capture survive state polling. First render installs the full
// markup; later renders patch the stable regions only.

import { cleanConfig, fanService, readNumberEntity, switchService, thresholdService } from './fan-model.js';
import { buildCardMarkup } from './fan-view.js';
import { collectFaults, detectEngine, faultKey, matchEngineToItems } from './engine-model.js';

const nodeKey = (node) => (node.nodeType === 1
  ? (node.getAttribute('data-key') || (node.hasAttribute('data-mode') ? `mode:${node.getAttribute('data-mode')}` : ''))
  : '');

// Ported verbatim from the legacy card: attribute diff + keyed child matching.
const patchLive = (target, next) => {
  if (target.nodeType === 3) {
    if (target.data !== next.data) target.data = next.data;
    return;
  }
  for (const attr of [...target.attributes]) if (!next.hasAttribute(attr.name)) target.removeAttribute(attr.name);
  for (const attr of [...next.attributes]) if (target.getAttribute(attr.name) !== attr.value) target.setAttribute(attr.name, attr.value);
  const original = [...target.childNodes];
  const used = new Set();
  for (const [index, child] of [...next.childNodes].entries()) {
    const key = nodeKey(child);
    let old = key ? original.find((n) => nodeKey(n) === key && !used.has(n)) : original[index];
    if (old && (used.has(old) || nodeKey(old) !== key || old.nodeType !== child.nodeType || old.nodeName !== child.nodeName)) old = null;
    if (!old) {
      target.insertBefore(child, target.childNodes[index] || null);
      continue;
    }
    used.add(old);
    if (target.childNodes[index] !== old) target.insertBefore(old, target.childNodes[index] || null);
    patchLive(old, child);
  }
  for (const old of original) if (!used.has(old) && old.parentNode === target) old.remove();
};

const PATCH_REGIONS = ['.header', '.global summary', '.global-body', '.fans', '.confirm-slot', '.fault-slot', '.card-note'];

export class UninusGreenhouseFanCard extends HTMLElement {
  static get buildVersion() {
    return typeof __CARD_VERSION__ !== 'undefined' ? __CARD_VERSION__ : '0.0.0-dev';
  }

  // HA contract: getConfigElement() must return an ELEMENT (an instance
  // created via document.createElement of a REGISTERED tag), never the class
  // itself. Returning the class makes the picker call addEventListener on a
  // function → "…addEventListener is not a function". index.js defines the
  // editor tag at module load, so createElement yields a real editor here.
  static getConfigElement() {
    return document.createElement('uninus-greenhouse-fan-card-editor');
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.config = null;
    this._hass = null;
    this._expanded = false; // details.global open state, kept across re-renders
    this._wired = false;
    this._ackFaults = new Set(); // M5 decision #8: acknowledged fault keys
  }

  setConfig(value) {
    const next = cleanConfig(value);
    if (this.config && JSON.stringify(this.config) === JSON.stringify(next)) return;
    this.config = next;
    // Config changes can restructure the card (strip appears/disappears,
    // items added/removed) — force a full install instead of region patching.
    this._fullRender = true;
    this._confirmOff = false;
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
    if (!this._wired) {
      this._wired = true;
      this.shadowRoot.addEventListener('click', (e) => {
        // M3: mode switch — turning OFF asks for in-card confirmation first.
        // preventDefault keeps the click from also toggling <details>.
        const sw = e.target.closest?.('button.mode-switch');
        if (sw && !sw.disabled) {
          e.preventDefault();
          e.stopPropagation();
          this.handleModeSwitch();
          return;
        }
        const cf = e.target.closest?.('button[data-confirm]');
        if (cf) {
          e.preventDefault();
          e.stopPropagation();
          this.handleConfirm(cf.getAttribute('data-confirm'));
          return;
        }
        // M5 decision #8: acknowledge collapses the banner into the capsule;
        // the capsule re-expands it.
        const ack = e.target.closest?.('button[data-ack]');
        if (ack) {
          e.preventDefault();
          e.stopPropagation();
          this.ackAllFaults();
          return;
        }
        const cap = e.target.closest?.('[data-ack-open]');
        if (cap) {
          e.preventDefault();
          e.stopPropagation();
          this.expandFaults();
          return;
        }
        // M5 decision 1(c): manual fan buttons (view gates disabled state).
        const fanBtn = e.target.closest?.('button[data-fan]');
        if (fanBtn && !fanBtn.disabled) {
          e.preventDefault();
          e.stopPropagation();
          this.manualFan(fanBtn.getAttribute('data-fan'), fanBtn.getAttribute('data-mode'));
          return;
        }
        const more = e.target.closest?.('[data-more-info]');
        if (more) {
          e.preventDefault();
          e.stopPropagation();
          this.openMoreInfo(more.getAttribute('data-more-info'));
        }
      });
      // M3: threshold sliders commit on change (drag-end), never on input.
      this.shadowRoot.addEventListener('change', (e) => this.handleChange(e));
      // toggle does not bubble — capture phase on the shadow root.
      this.shadowRoot.addEventListener('toggle', (e) => {
        if (e.target?.matches?.('details.global')) this._expanded = !!e.target.open;
      }, true);
    }
    this.render();
  }

  // --- M5 write paths (native services only — plan §3.2) -----------------

  // One fault computation per render/handler: engine detection → per-fan
  // bundles → fault derivation. The view re-uses this exact result via
  // options.faults, so banner lines and ack keys can never diverge.
  currentFaults() {
    const now = Date.now() / 1000;
    const engine = detectEngine(this._hass?.states || {});
    const items = this.config?.items || [];
    const match = matchEngineToItems(engine, items);
    return { now, ...collectFaults(engine, match, items, this._hass, now) };
  }

  currentFaultKeys(faults) {
    return new Set([
      ...(faults.fanFaults || []).map(faultKey),
      ...(faults.structuralFaults || []).map((s) => s.key),
    ]);
  }

  // Decision #8: acknowledging collapses the banner into the capsule; the
  // acknowledgement lives as long as the fault condition does (pruned every
  // render) and a NEW fault (new key) re-shows the full banner.
  ackAllFaults() {
    const faults = this.currentFaults();
    for (const key of this.currentFaultKeys(faults)) this._ackFaults.add(key);
    this.render();
  }

  expandFaults() {
    const faults = this.currentFaults();
    for (const key of this.currentFaultKeys(faults)) this._ackFaults.delete(key);
    this.render();
  }

  // Decision 1(c): buttons only fire while enabled (view gates on the
  // auto_master switch state); the service call is plain HA, never an
  // engine backend command.
  manualFan(fanId, mode) {
    const svc = fanService(fanId, mode === 'on');
    if (svc) this._hass?.callService?.(svc.domain, svc.service, { entity_id: svc.entity_id });
  }

  handleModeSwitch() {
    const entityId = this.config?.auto_master_switch;
    const currentlyOn = this._hass?.states?.[entityId]?.state === 'on';
    if (currentlyOn) {
      // Turning auto OFF disarms engine actuation — confirm first
      // (rollup-causal precedent).
      this._confirmOff = true;
      this.render();
      return;
    }
    const svc = switchService(entityId, true);
    if (svc) this._hass?.callService?.(svc.domain, svc.service, { entity_id: svc.entity_id });
  }

  handleConfirm(action) {
    if (action === 'off') {
      const svc = switchService(this.config?.auto_master_switch, false);
      if (svc) this._hass?.callService?.(svc.domain, svc.service, { entity_id: svc.entity_id });
    }
    this._confirmOff = false;
    this.render();
  }

  handleChange(e) {
    const slider = e.target.closest?.('input[type=range][data-threshold]');
    if (!slider) return;
    const key = slider.getAttribute('data-threshold');
    const svc = thresholdService(this.config?.thresholds?.[key]);
    if (!svc) return;
    const value = Number(slider.value);
    if (!Number.isFinite(value)) return;
    this._hass?.callService?.(svc.domain, svc.service, { entity_id: svc.entity_id, value });
  }

  openMoreInfo(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
  }

  render() {
    if (!this.config) return;
    this.setAttribute('data-theme', this.config.theme);
    const faults = this.currentFaults();
    // Prune stale acknowledgements: a resolved fault must never linger
    // (decision #8), and a re-appearing fault is a NEW key → full banner.
    const currentKeys = this.currentFaultKeys(faults);
    this._ackFaults = new Set([...this._ackFaults].filter((k) => currentKeys.has(k)));
    const html = buildCardMarkup(this.config, this._hass, {
      expanded: this._expanded,
      confirmOff: this._confirmOff,
      ackedFaults: [...this._ackFaults],
      now: faults.now,
      faults: { fanFaults: faults.fanFaults, structuralFaults: faults.structuralFaults },
    });
    const existing = this.shadowRoot.querySelector('.card');
    const canPatch = !!existing && !this._fullRender
      && typeof document !== 'undefined' && typeof document.createElement === 'function';
    this._fullRender = false;
    if (canPatch) {
      const next = document.createElement('template');
      next.innerHTML = html;
      const card = next.content.querySelector('.card');
      if (card && existing.className !== card.className) existing.className = card.className;
      for (const selector of PATCH_REGIONS) {
        const old = this.shadowRoot.querySelector(selector);
        const fresh = next.content.querySelector(selector);
        if (old && fresh) patchLive(old, fresh);
      }
      // Range inputs: sync the live property from entity state unless the
      // slider is focused (mid-drag) — attribute-only updates never move a
      // dirty input, so external edits would otherwise land stale.
      for (const slider of this.shadowRoot.querySelectorAll('input[type=range][data-threshold]')) {
        if (this.shadowRoot.activeElement === slider) continue;
        const value = readNumberEntity(this._hass?.states?.[this.config.thresholds?.[slider.getAttribute('data-threshold')]]);
        if (Number.isFinite(value)) slider.value = String(value);
      }
    } else {
      this.shadowRoot.innerHTML = html;
    }
  }

  getCardSize() {
    return Math.max(3, (this.config?.items?.length || 0) * 3);
  }
}
