// Regression guard for the HA card-editor contract:
// getConfigElement() MUST return an ELEMENT (document.createElement of the
// registered editor tag), never the editor CLASS. Returning the class made
// the Lovelace picker call addEventListener on a function and fail with
// "…addEventListener is not a function" (seen live on the test instance).
//
// No DOM library is installed, so this module stubs the minimal globals the
// card class needs at import time. The real registration + full-form render
// is verified in the browser harness (tests/harness.html); this guard keeps
// CI honest about the element-vs-class shape.
import test from 'node:test';
import assert from 'node:assert/strict';

const EDITOR_TAG = 'uninus-greenhouse-fan-card-editor';
const requested = [];

// fan-card.js's class extends HTMLElement; getConfigElement calls
// document.createElement. Provide both before importing the module.
globalThis.HTMLElement = globalThis.HTMLElement || class HTMLElement {};
globalThis.document = {
  createElement: (tag) => {
    requested.push(tag);
    return {
      tagName: String(tag).toUpperCase(),
      __tag: tag,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
      appendChild() {},
      shadowRoot: null,
    };
  },
};
globalThis.customElements = { get: () => undefined, define: () => {} };

const { UninusGreenhouseFanCard } = await import('../src/fan-card.js');

test('getConfigElement is a static method on the card class', () => {
  assert.equal(typeof UninusGreenhouseFanCard.getConfigElement, 'function');
});

test('getConfigElement returns an element, not the class', () => {
  const el = UninusGreenhouseFanCard.getConfigElement();
  assert.ok(el, 'getConfigElement returned nothing');
  assert.equal(typeof el, 'object',
    'getConfigElement must return an element (object), not the class (function)');
  assert.equal(typeof el.addEventListener, 'function',
    'the returned element must support addEventListener — the HA picker calls it');
  assert.deepEqual(requested, [EDITOR_TAG],
    `getConfigElement must createElement the registered editor tag (${EDITOR_TAG})`);
  assert.equal(el.__tag, EDITOR_TAG);
});
