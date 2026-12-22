'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'styless.css'), 'utf8');

test('Cost & stock is visible in the initial Add Product markup', () => {
  assert.match(htmlSource, /id="invMoreDetailsRow" style="display:flex;"/);
  assert.match(htmlSource, /id="invMoreDetailsToggle"[^>]*aria-expanded="true"/);
  assert.match(htmlSource, /id="invCost"[^>]*placeholder="Cost price"/);
  assert.match(htmlSource, /id="invQty"[^>]*placeholder="Stock qty"/);
});

test('Add and Edit Product both keep cost and stock expanded by default', () => {
  const clearStart = inventorySource.indexOf('function clearAddForm(preservePendingImages = false)');
  const clearEnd = inventorySource.indexOf('function ', clearStart + 10);
  const clearBlock = inventorySource.slice(clearStart, clearEnd);
  assert.match(clearBlock, /moreRow\) moreRow\.style\.display = 'flex'/);
  assert.match(clearBlock, /moreToggle\.setAttribute\('aria-expanded', 'true'\)/);

  const editStart = inventorySource.indexOf('// Keep core inventory fields visible while editing');
  const editEnd = inventorySource.indexOf('const addProductBtn', editStart);
  const editBlock = inventorySource.slice(editStart, editEnd);
  assert.match(editBlock, /moreRow\.style\.display = 'flex'/);
  assert.match(editBlock, /moreToggle\.setAttribute\('aria-expanded', 'true'\)/);
});

test('Add Product workspace locks background scroll and restores the exact previous position', () => {
  const helperStart = inventorySource.indexOf('let addWorkspaceScrollState = null;');
  const helperEnd = inventorySource.indexOf('function selectedCanonicalId()', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helperSource = inventorySource.slice(helperStart, helperEnd);
  const calls = [];
  const body = { style: { position: '', top: '', left: '', right: '', width: '', overflow: '' } };
  const sandbox = {
    document: { body, documentElement: { scrollTop: 0 } },
    window: { scrollY: 438, pageYOffset: 438, scrollTo: (...args) => calls.push(args) }
  };
  vm.runInNewContext(helperSource + '\nthis.lock = lockAddWorkspaceBackgroundScroll; this.unlock = unlockAddWorkspaceBackgroundScroll;', sandbox);
  sandbox.lock();
  assert.equal(body.style.position, 'fixed');
  assert.equal(body.style.top, '-438px');
  assert.equal(body.style.overflow, 'hidden');
  sandbox.unlock();
  assert.equal(body.style.position, '');
  assert.equal(body.style.top, '');
  assert.equal(body.style.overflow, '');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 0);
  assert.equal(calls[0][1], 438);
});

test('workspace has one momentum-enabled scroll surface with safe-area padding', () => {
  const start = cssSource.indexOf('.add-product-workspace-content {');
  const end = cssSource.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  const rule = cssSource.slice(start, end);
  assert.match(rule, /overflow-y:\s*auto/);
  assert.match(rule, /overflow-x:\s*hidden/);
  assert.match(rule, /-webkit-overflow-scrolling:\s*touch/);
  assert.match(rule, /overscroll-behavior-y:\s*contain/);
  assert.match(rule, /env\(safe-area-inset-bottom/);
  assert.match(cssSource, /\.add-product-workspace\s*\{[\s\S]*?height:\s*100dvh[\s\S]*?overflow:\s*hidden/);
});

test('opening the form does not auto-open the mobile keyboard or preserve a stale scroll offset', () => {
  const showStart = inventorySource.indexOf('function showAddForm()');
  const showEnd = inventorySource.indexOf('function hideAddForm()', showStart);
  const showBlock = inventorySource.slice(showStart, showEnd);
  assert.match(showBlock, /content\.scrollTop = 0/);
  assert.match(showBlock, /window\.matchMedia\s*&&\s*window\.matchMedia\('\(pointer: fine\)'\)\.matches/);
  assert.doesNotMatch(showBlock, /requestAnimationFrame\(\(\) =>\s*\{\s*requestAnimationFrame/);
});

test('rapid reopen cancels the pending close timer so the workspace is not hidden after reopening', () => {
  const showStart = inventorySource.indexOf('function showAddForm()');
  const hideEnd = inventorySource.indexOf('function populateCategoryDropdown()', showStart);
  const block = inventorySource.slice(showStart, hideEnd);
  assert.match(block, /if \(addWorkspaceCloseTimer\) \{\s*clearTimeout\(addWorkspaceCloseTimer\)/);
  assert.match(block, /addWorkspaceCloseTimer = setTimeout\(/);
  assert.match(block, /unlockAddWorkspaceBackgroundScroll\(\)/);
});
