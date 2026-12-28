// UNiNUS Greenhouse Fan Card — entry point.
//
// Registers the card element with the UNPREFIXED tag name. HA's card picker
// prepends `custom:` itself (cardKey / _renderCardElement); registering
// `custom:<tag>` here would double-prefix it and the picker spins forever
// (family pitfall, rule-engine-card v0.19.1). The M2 editor element is
// registered here too — getConfigElement() must return an ELEMENT built via
// document.createElement of this REGISTERED tag (returning the class itself
// breaks the picker with "…addEventListener is not a function").

import { UninusGreenhouseFanCard } from './fan-card.js';
import { UninusGreenhouseFanCardEditor } from './fan-editor.js';

const TAG = 'uninus-greenhouse-fan-card';
const EDITOR_TAG = 'uninus-greenhouse-fan-card-editor';

if (!customElements.get(TAG)) {
  customElements.define(TAG, UninusGreenhouseFanCard);
}
// M2: register the editor tag at module load so the card's getConfigElement()
// can document.createElement it later (returning the class instead of an
// element is what breaks the picker with "…addEventListener is not a function").
if (!customElements.get(EDITOR_TAG)) {
  customElements.define(EDITOR_TAG, UninusGreenhouseFanCardEditor);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === TAG)) {
  window.customCards.push({
    type: TAG,
    name: 'UNiNUS Greenhouse Fan',
    description: '溫室風扇卡片:風扇群組顯示與手動操作;控制邏輯由溫室規則引擎承擔',
  });
}
