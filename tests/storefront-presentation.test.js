'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const catalogSource = fs.readFileSync(path.join(__dirname, '..', 'catalog.js'), 'utf8');
const cssStart = catalogSource.indexOf('  function injectCSS() {');
const cssEnd = catalogSource.indexOf('\n  /* ── 5. BUILD HTML SHELL', cssStart);
assert.ok(cssStart >= 0 && cssEnd > cssStart, 'storefront CSS injector must remain independently testable');

function emittedCatalogCss() {
  const source = catalogSource.slice(cssStart, cssEnd);
  let emitted = '';
  const style = {};
  const document = {
    getElementById() { return null; },
    createElement(tag) {
      assert.equal(tag, 'style');
      return style;
    },
    head: { appendChild(node) { emitted = node.textContent; } }
  };
  vm.runInNewContext(source + '\ninjectCSS();', { document }, { filename: 'catalog-css-harness.js' });
  return emitted;
}

test('storefront tagline remains secondary, wrapped, and follows the store identity', () => {
  const css = emittedCatalogCss();
  assert.ok(css.includes('#cat-tagline{display:none;width:100%;max-width:640px;min-width:0;'));
  assert.ok(css.includes('font-size:11px;font-style:italic;font-weight:400;text-align:center;'));
  assert.ok(css.includes('white-space:normal;overflow-wrap:anywhere;word-break:normal;'));

  const avatar = catalogSource.indexOf('expanded.appendChild(avatar);');
  const name = catalogSource.indexOf('expanded.appendChild(sname);', avatar);
  const meta = catalogSource.indexOf('expanded.appendChild(hdrMeta);', name);
  const tagline = catalogSource.indexOf('expanded.appendChild(taglineEl);', meta);
  assert.ok(avatar < name && name < meta && meta < tagline,
    'store name and status must lead; tagline follows as supporting detail');
});

test('storefront product browsing keeps a phone-first grid and scales up on larger screens', () => {
  const css = emittedCatalogCss();
  assert.ok(css.includes('grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:0 14px;'));
  assert.ok(css.includes('@media(min-width:620px){#cat-grid{grid-template-columns:repeat(3,minmax(0,1fr))'));
  assert.ok(css.includes('@media(min-width:980px){#cat-grid{grid-template-columns:repeat(4,minmax(0,1fr))'));
  assert.ok(css.includes('.cat-card{min-width:0;background:linear-gradient'));
  assert.ok(css.includes('.cat-price{font-size:16px;font-weight:850'));
  assert.ok(css.includes('.cat-add-btn{display:flex;align-items:center;justify-content:center'));
});
