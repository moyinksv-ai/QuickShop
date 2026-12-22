'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'indexeddb_sync.js'), 'utf8');

function loadAccountChangeGuard() {
  const start = source.indexOf('function rethrowAccountChanged(error) {');
  const end = source.indexOf('\n      var allPending', start);
  assert.ok(start >= 0 && end > start, 'production account-change propagation helper must exist');
  const sandbox = {};
  vm.runInNewContext(source.slice(start, end) + '\nthis.rethrow = rethrowAccountChanged;', sandbox);
  return sandbox.rethrow;
}

test('account-change errors escape a per-group catch and prevent subsequent mutation groups', async () => {
  const rethrow = loadAccountChangeGuard();
  const accountChanged = new Error('account switched');
  accountChanged.code = 'QS_ACCOUNT_CHANGED';
  let swallowed = false;
  let laterMutationCalls = 0;

  async function runMutationGroup() {
    try {
      throw accountChanged;
    } catch (error) {
      rethrow(error);
      swallowed = true;
    }
    laterMutationCalls++;
  }

  await assert.rejects(runMutationGroup(), error => error === accountChanged);
  assert.equal(swallowed, false);
  assert.equal(laterMutationCalls, 0);
});

test('ordinary transient and validation errors remain group-level failures, not account aborts', () => {
  const rethrow = loadAccountChangeGuard();
  assert.doesNotThrow(() => rethrow(new Error('temporary network failure')));
  assert.doesNotThrow(() => rethrow({ code: '23514', message: 'validation failed' }));
});

test('every server mutation boundary checks account identity before and after the request', () => {
  const mutations = [
    "supabase.storage.from('user_images').upload(",
    "supabase.rpc('qs_upsert_products_and_listings_v3'",
    "supabase.rpc('qs_delete_product_v3'",
    "supabase.from('sales')\n            .upsert(",
    "supabase.from('sales').delete()",
    "supabase.rpc('qs_sync_notes_v3'",
    "supabase.rpc('qs_delete_note_v3'",
    "supabase.rpc('qs_apply_stock_delta_v3'",
    "supabase.rpc('qs_record_sale_v3'",
    "supabase.rpc('qs_reverse_sale_v3'"
  ];

  for (const mutation of mutations) {
    const index = source.indexOf(mutation);
    assert.ok(index >= 0, 'expected mutation call: ' + mutation);
    const before = source.slice(Math.max(0, index - 180), index);
    const afterEnd = source.indexOf(';', index);
    assert.ok(afterEnd > index, 'mutation statement must terminate: ' + mutation);
    const after = source.slice(afterEnd, afterEnd + 140);
    assert.match(before, /assertCurrentSyncAccount\(\);\s*$/, 'missing pre-request account guard: ' + mutation);
    assert.match(after, /^;\s*assertCurrentSyncAccount\(\);/, 'missing post-request account guard: ' + mutation);
  }
});

test('all account-sensitive group catches rethrow QS_ACCOUNT_CHANGED instead of continuing', () => {
  const required = [
    'catch (imageError) {\n            rethrowAccountChanged(imageError);',
    'catch (deleteError) {\n          if (deleteError && deleteError.code === \'QS_ACCOUNT_CHANGED\') throw deleteError;',
    "catch (e) { rethrowAccountChanged(e); console.error('[qsdb] Sale insert threw:'",
    "catch (e) { rethrowAccountChanged(e); console.error('[qsdb] Sale delete threw:'",
    "catch (e) { rethrowAccountChanged(e); console.error('[qsdb] Version-aware note upsert failed:'",
    'catch (noteDeleteError) {\n          rethrowAccountChanged(noteDeleteError);',
    'catch (e) {\n          rethrowAccountChanged(e);\n          warn(\'[qsdb] atomic stock intent failed',
    'catch (e) {\n          rethrowAccountChanged(e);\n          warn(\'[qsdb] atomic sale failed',
    'catch (e) {\n          rethrowAccountChanged(e);\n          // A second device may already have reversed this sale'
  ];
  for (const snippet of required) assert.ok(source.includes(snippet), 'missing account-change propagation: ' + snippet);
});
