'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'catalog.js'), 'utf8');
const start = source.indexOf('    // Phone lookup is optional storefront enhancement, never a render dependency.');
const end = source.indexOf('    if (!_rpcDone) {', start);
assert.ok(start >= 0 && end > start, 'optional phone lookup block must be extractable');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('a pending vendor-phone RPC never holds up storefront bootstrap', async () => {
  const pending = deferred();
  const context = {
    SELLER_PHONE: '',
    storeId: 'vendor-uuid',
    client: { rpc: () => pending.promise }
  };
  vm.createContext(context);

  vm.runInContext(
    source.slice(start, end) + '\nstorefrontContinued = true;',
    context,
    { filename: 'catalog-phone-nonblocking-harness.js' }
  );

  assert.equal(context.storefrontContinued, true,
    'catalogue bootstrap must continue while the optional phone request is pending');
  assert.equal(context.SELLER_PHONE, '',
    'the phone is not fabricated before the RPC resolves');

  pending.resolve({ data: '+2348012345678', error: null });
  await pending.promise;
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(context.SELLER_PHONE, '2348012345678',
    'the WhatsApp destination is still populated when the RPC eventually succeeds');
});

test('a failed vendor-phone RPC is non-fatal to storefront bootstrap', async () => {
  const pending = deferred();
  const context = {
    SELLER_PHONE: '',
    storeId: 'vendor-uuid',
    client: { rpc: () => pending.promise }
  };
  vm.createContext(context);

  vm.runInContext(
    source.slice(start, end) + '\nstorefrontContinued = true;',
    context,
    { filename: 'catalog-phone-nonblocking-harness.js' }
  );

  assert.equal(context.storefrontContinued, true);
  pending.reject(new Error('phone lookup unavailable'));
  await assert.doesNotReject(async () => {
    await pending.promise.catch(() => {});
    await new Promise((resolve) => setImmediate(resolve));
  });
  assert.equal(context.SELLER_PHONE, '');
});
