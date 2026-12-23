'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'appss.js'), 'utf8');

function extractFunction(source, startText, endText) {
  const start = source.indexOf(startText);
  const end = source.indexOf(endText, start);
  assert.ok(start >= 0 && end > start, 'expected function boundaries must exist');
  return source.slice(start, end);
}

const loadingDecisionSource = extractFunction(
  appSource,
  'function shouldShowBlockingSyncOverlay',
  'async function syncCloudDataInternal'
);
const syncWrapperSource = extractFunction(
  appSource,
  'async function syncCloudData(user, options = {})',
  'function isRetryableCloudSyncError'
);

function makeBody(classes) {
  const values = new Set(classes || []);
  return { classList: { contains: name => values.has(name) } };
}

function runLoadingDecision(source, user, state, storage, body) {
  const sandbox = {};
  vm.runInNewContext(source + '\nthis.decide = shouldShowBlockingSyncOverlay;', sandbox);
  return sandbox.decide(user, state, storage, body);
}

test('initial sync blocks only when no usable local data or completed-sync marker exists', () => {
  const user = { id: 'vendor-1' };
  const storage = { getItem: () => null };
  const appBody = makeBody(['mode-app']);
  assert.equal(runLoadingDecision(loadingDecisionSource, user, {}, storage, appBody), true);
  assert.equal(runLoadingDecision(loadingDecisionSource, user, { products: [{ id: 'p1' }] }, storage, appBody), false);
  assert.equal(runLoadingDecision(loadingDecisionSource, user, { sales: [{ id: 's1' }] }, storage, appBody), false);
  assert.equal(runLoadingDecision(
    loadingDecisionSource, user, {}, { getItem: key => key === 'qs_initial_sync_complete_vendor-1' ? 'true' : null }, appBody
  ), false);
  assert.equal(runLoadingDecision(loadingDecisionSource, user, {}, storage, makeBody(['mode-app', 'qs-cat-early'])), false);
  assert.equal(runLoadingDecision(loadingDecisionSource, user, {}, storage, makeBody([])), false);
});

test('mutation check: removing the storefront guard makes the loading-decision test fail', () => {
  const mutant = loadingDecisionSource.replace("body.classList.contains('qs-cat-early')", 'false');
  assert.notEqual(mutant, loadingDecisionSource);
  assert.equal(
    runLoadingDecision(mutant, { id: 'vendor-1' }, {}, { getItem: () => null }, makeBody(['mode-app', 'qs-cat-early'])),
    true
  );
});

test('cloud sync wrapper times out, releases its lock and hides only its own blocker', async () => {
  const sandbox = {
    calls: [],
    Promise,
    setTimeout,
    clearTimeout,
    syncCloudDataInternal: () => new Promise(() => {})
  };
  const harness = [
    'let _syncRunSequence = 0;',
    'let _syncBlockingOverlayActive = true;',
    'let _syncInProgressRunId = 1;',
    'let _syncBlockingOverlayRunId = 1;',
    'let syncCloudInFlightPromise = null;',
    'let syncCloudInFlightUserId = null;',
    'let isSyncInProgress = true;',
    'function showLoading(value) { calls.push(value); }',
    syncWrapperSource,
    'this.runSync = syncCloudData;',
    'this.readState = function () { return { inProgress: isSyncInProgress, inFlight: syncCloudInFlightPromise, userId: syncCloudInFlightUserId }; };'
  ].join('\n');
  vm.runInNewContext(harness, sandbox);

  const result = await sandbox.runSync({ id: 'vendor-1' }, { timeoutMs: 10 });
  assert.equal(result.timedOut, true);
  assert.equal(result.reason, 'timeout');
  assert.deepEqual(sandbox.calls, [false]);
  const state = sandbox.readState();
  assert.equal(state.inProgress, false);
  assert.equal(state.inFlight, null);
  assert.equal(state.userId, null);
});

test('initial auth continues to referral attribution after the bounded sync result', () => {
  const authStart = appSource.indexOf('async function handleAuthUser(user)');
  const syncWait = appSource.indexOf('const initialSyncResult = await syncCloudData(user, { force: true });', authStart);
  const referral = appSource.indexOf('// ── Durable referral attribution', authStart);
  const authEvent = appSource.indexOf("document.dispatchEvent(new Event('qs:user:auth'))", authStart);
  assert.ok(authStart >= 0 && syncWait > authStart && referral > syncWait && authEvent > referral);
  assert.match(appSource, /localStorage\.setItem\('qs_initial_sync_complete_' \+ user\.id, 'true'\)/);
});

test('post-sync refresh repaints only the currently visible vendor view', () => {
  const source = extractFunction(
    appSource,
    'function renderActiveViewAfterSync()',
    'async function syncCloudDataInternal'
  );
  const calls = [];
  const sandbox = {
    document: { querySelector: () => ({ id: 'notesPanel' }) },
    renderChips: () => calls.push('chips'),
    renderDashboard: () => calls.push('dashboard'),
    renderProducts: () => calls.push('products'),
    renderInventory: () => calls.push('inventory'),
    renderNotes: () => calls.push('notes'),
    renderReports: () => calls.push('reports'),
    renderCategoryEditor: () => calls.push('categories')
  };
  vm.runInNewContext(source + '\nthis.refresh = renderActiveViewAfterSync;', sandbox);
  sandbox.refresh();
  assert.deepEqual(calls, ['notes']);

  calls.length = 0;
  sandbox.document.querySelector = () => ({ id: 'homePanel' });
  sandbox.refresh();
  assert.deepEqual(calls, ['chips', 'dashboard', 'products']);

  calls.length = 0;
  sandbox.document.querySelector = () => ({ id: 'inventoryPanel' });
  sandbox.refresh();
  assert.deepEqual(calls, ['inventory']);

  calls.length = 0;
  sandbox.document.querySelector = () => ({ id: 'reportsPanel' });
  sandbox.refresh();
  assert.deepEqual(calls, ['reports']);

  calls.length = 0;
  sandbox.document.querySelector = () => ({ id: 'settingsPanel' });
  sandbox.refresh();
  assert.deepEqual(calls, ['categories']);
});

test('a stale account sync completion cannot release a newer account sync lock or overlay', () => {
  const internalStart = appSource.indexOf('async function syncCloudDataInternal');
  const finallyStart = appSource.indexOf('\n    finally {', internalStart);
  const finallyOpen = appSource.indexOf('{', finallyStart);
  const finallyEnd = appSource.indexOf('\n    }\n    if (!isCurrentSyncRun())', finallyOpen);
  assert.ok(internalStart >= 0 && finallyStart > internalStart && finallyOpen > finallyStart && finallyEnd > finallyOpen,
    'sync cleanup must retain an identifiable owner-guarded finally block');
  const cleanupBody = appSource.slice(finallyOpen + 1, finallyEnd);

  const sandbox = { calls: [], Date };
  const harness = [
    'let isSyncInProgress = true;',
    'let _syncInProgressRunId = 2;',
    'let _syncBlockingOverlayActive = true;',
    'let _syncBlockingOverlayRunId = 2;',
    'let _lastSyncAt = 0;',
    'const ownerSyncRunId = 1;',
    'const isCurrentSyncRun = () => false;',
    'function showLoading(value) { calls.push(value); }',
    'function completeOldRun() {' + cleanupBody + '}',
    'this.complete = completeOldRun;',
    'this.readState = () => ({ inProgress: isSyncInProgress, owner: _syncInProgressRunId, overlay: _syncBlockingOverlayActive, overlayOwner: _syncBlockingOverlayRunId, lastSyncAt: _lastSyncAt });'
  ].join('\n');
  vm.runInNewContext(harness, sandbox);
  sandbox.complete();

  const state = sandbox.readState();
  assert.equal(state.inProgress, true);
  assert.equal(state.owner, 2);
  assert.equal(state.overlay, true);
  assert.equal(state.overlayOwner, 2);
  assert.deepEqual(sandbox.calls, []);
  assert.equal(state.lastSyncAt, 0);
});

test('the current sync owner can still release its own lock and blocking overlay', () => {
  const internalStart = appSource.indexOf('async function syncCloudDataInternal');
  const finallyStart = appSource.indexOf('\n    finally {', internalStart);
  const finallyOpen = appSource.indexOf('{', finallyStart);
  const finallyEnd = appSource.indexOf('\n    }\n    if (!isCurrentSyncRun())', finallyOpen);
  const cleanupBody = appSource.slice(finallyOpen + 1, finallyEnd);
  const sandbox = { calls: [], Date };
  const harness = [
    'let isSyncInProgress = true;',
    'let _syncInProgressRunId = 2;',
    'let _syncBlockingOverlayActive = true;',
    'let _syncBlockingOverlayRunId = 2;',
    'let _lastSyncAt = 0;',
    'const ownerSyncRunId = 2;',
    'const isCurrentSyncRun = () => true;',
    'function showLoading(value) { calls.push(value); }',
    'function completeCurrentRun() {' + cleanupBody + '}',
    'this.complete = completeCurrentRun;',
    'this.readState = () => ({ inProgress: isSyncInProgress, owner: _syncInProgressRunId, overlay: _syncBlockingOverlayActive, overlayOwner: _syncBlockingOverlayRunId, lastSyncAt: _lastSyncAt });'
  ].join('\n');
  vm.runInNewContext(harness, sandbox);
  sandbox.complete();

  const state = sandbox.readState();
  assert.equal(state.inProgress, false);
  assert.equal(state.owner, null);
  assert.equal(state.overlay, false);
  assert.equal(state.overlayOwner, null);
  assert.deepEqual(sandbox.calls, [false]);
  assert.ok(state.lastSyncAt > 0);
});
