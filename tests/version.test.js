import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('built bundle carries the package version', async (t) => {
  let bundle;
  try {
    bundle = await readFile(new URL(`../${pkg.main}`, import.meta.url), 'utf8');
  } catch {
    t.skip('bundle not built yet');
    return;
  }
  assert.ok(bundle.includes(`v${pkg.version}`), `bundle banner missing v${pkg.version}`);
  assert.ok(bundle.includes(pkg.version), 'bundle missing version literal');
});

test('hacs.json points at the built bundle', async () => {
  const hacs = JSON.parse(await readFile(new URL('../hacs.json', import.meta.url), 'utf8'));
  assert.equal(hacs.filename, pkg.main);
});
