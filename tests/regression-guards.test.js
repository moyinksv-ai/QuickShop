'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
const adminHtml = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
const adminApiSource = fs.readFileSync(path.join(root, 'api/admin.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const qsInitSource = fs.readFileSync(path.join(root, 'qs-init.js'), 'utf8');
const catalogSource = fs.readFileSync(path.join(root, 'catalog.js'), 'utf8');
const supabaseLoaderSource = fs.readFileSync(path.join(root, 'supabase-loader.js'), 'utf8');
const marketHtml = fs.readFileSync(path.join(root, 'search.html'), 'utf8');
const styleSource = fs.readFileSync(path.join(root, 'styless.css'), 'utf8');
const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
const indexedDbSyncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');

function countMatches(source, regex) {
  return Array.from(source.matchAll(regex)).length;
}

test('restock actions use one consistent verb', () => {
  assert.match(appSource, /'Restock ' \+ a\.suggest, '#ef4444'/);
  assert.match(appSource, /'Restock ' \+ a\.suggest, '#f59e0b'/);
  assert.doesNotMatch(appSource, /'Order ' \+ a\.suggest/);
  assert.doesNotMatch(indexHtml, /Whatsapp catalogue sharing/);
});


test('sell and restock modal labels and mode-specific rows are set on every open', () => {
  const openStart = appSource.indexOf('  function openModalFor(mode, productId) {');
  const openEnd = appSource.indexOf('  // FIX 3: _modalConfirmLock', openStart);
  assert.ok(openStart >= 0 && openEnd > openStart, 'openModalFor must remain a single identifiable modal-state owner');
  const openModalSource = appSource.slice(openStart, openEnd);

  assert.match(openModalSource, /const isSell = mode === 'sell';/);
  assert.match(openModalSource, /titleEl\.textContent = isSell \? 'Sell item' : 'Restock';/);
  assert.match(openModalSource, /confirm\.textContent = isSell \? 'Confirm sale' : 'Confirm restock';/);
  assert.match(openModalSource, /totalEl\.style\.display = isSell \? '' : 'none';/);
  assert.match(openModalSource, /if \(isSell\) totalEl\.textContent = 'Total \\u2014 '/);
  assert.match(openModalSource, /const modalErrorEl = \$\('modalError'\);\s*if \(modalErrorEl\) modalErrorEl\.textContent = '';/);
  assert.match(openModalSource, /if \(confirm\) confirm\.disabled = isSell;/,
    'sell must remain disabled until a payment method is selected; restock remains enabled');
});

test('vendor sign-out supports the Settings button being rendered after startup', () => {
  assert.match(
    appSource,
    /document\.addEventListener\('click', async function \(event\) \{[\s\S]*?target\.closest\('#btnLogout'\)/,
    'Sign Out must use delegated click handling for its dynamically rendered button'
  );
  assert.doesNotMatch(
    appSource,
    /const btnLogout = \$\('btnLogout'\);\s*if \(btnLogout\)\s*\{\s*btnLogout\.addEventListener/,
    'Do not bind the vendor Sign Out handler only during startup before Settings exists'
  );
  const logoutStart = appSource.indexOf('async function requestSignOut()');
  const logoutEnd = appSource.indexOf('function handleAuthLogout(options = {})', logoutStart);
  const logoutHandler = appSource.slice(logoutStart, logoutEnd);
  assert.match(logoutHandler, /const confirmed = await showConfirm\(\{[\s\S]*?title: 'Sign Out'[\s\S]*?message: 'Are you sure you want to sign out\?'/,
    'vendor sign-out must show the confirmation modal before changing auth state');
  assert.match(logoutHandler, /if \(!confirmed\) return false;/,
    'canceling sign-out must leave the current session active');
  assert.ok(logoutHandler.indexOf('await showConfirm') < logoutHandler.indexOf("supabase.auth.signOut"),
    'confirmation must happen before Supabase signOut');
  assert.match(appSource, /supabase\.auth\.signOut\(\{ scope: 'local' \}\)/);
  assert.match(appSource, /\['qs_session_active', 'qs_last_user_id', 'qs_user_cache'\]/);
  assert.match(appSource, /window\.location\.replace\(window\.location\.pathname\)/);
  assert.doesNotMatch(appSource, /btnBackToLanding\.addEventListener\('click'/, 'Home navigation must not have a competing appss.js handler');
  assert.match(qsInitSource, /window\.__qs_showLanding\(\)/, 'the canonical delegated handler must call the shared landing transition');
});


test('explicit auth-screen intent survives sign-out reloads and clears only on Home or successful login', () => {
  const logoutStart = appSource.indexOf('async function requestSignOut()');
  const logoutEnd = appSource.indexOf('function handleAuthLogout(options = {})', logoutStart);
  const logout = appSource.slice(logoutStart, logoutEnd);
  assert.match(logout, /sessionStorage\.setItem\('qs_auth_screen_intent', 'true'\)/,
    'sign-out must persist auth intent before Supabase emits SIGNED_OUT and before navigation');
  assert.match(appSource, /_authScreenIntent = sessionStorage\.getItem\('qs_auth_screen_intent'\) === 'true'/,
    'cold auth restoration must recognize the persistent same-tab intent');
  assert.match(appSource, /if \(options\.initialLoad && !_explicitSignOut && !_authScreenIntent &&/,
    'an explicit auth intent must suppress the default cold-visit landing transition');
  assert.match(qsInitSource, /sessionStorage\.setItem\('qs_auth_screen_intent', 'true'\)/,
    'opening Sign In/Sign Up from landing must persist the auth route too');
  assert.match(qsInitSource, /sessionStorage\.removeItem\('qs_auth_screen_intent'\)/,
    'the canonical Home transition must clear the auth route intent');
  assert.match(appSource, /sessionStorage\.removeItem\('qs_auth_screen_intent'\)/,
    'successful verified login must clear the signed-out auth intent');
  assert.match(indexHtml, /sessionStorage\.getItem\('qs_auth_screen_intent'\)/,
    'the early route classifier must restore auth before the landing DOM can paint');
});

test('landing and auth visibility are mutually exclusive, with one canonical Home transition', () => {
  assert.match(indexHtml, /body:not\(\.qs-show-auth\) #btnBackToLanding \{ display: none !important; \}/);
  assert.match(indexHtml, /body\.qs-show-auth #loginScreen #btnBackToLanding/);
  assert.match(
    indexHtml,
    /body:not\(\.qs-show-auth\):not\(\.mode-app\):not\(\.qs-cat-early\):not\(\.qs-auth-pending\):not\(\.qs-auth-transition-pending\) #qs-landing:not\(\.qs-hidden\) \{ display: block !important; \}/,
    'landing must never be force-shown while auth is active'
  );
  assert.doesNotMatch(
    indexHtml,
    /@media\s*\(max-width:\s*370px\)[\s\S]{0,180}\.ql-nav-browse\s*\{\s*display:\s*none/,
    'the top Marketplace link must remain available on narrow mobile screens'
  );
  assert.doesNotMatch(appSource, /btnBackToLanding\.addEventListener\('click'/, 'avoid competing Home click handlers');
  assert.match(qsInitSource, /body\.classList\.remove\('qs-show-auth', 'qs-auth-pending', 'qs-auth-transition-pending', 'qs-startup-pending', 'mode-app', 'qs-cat-early'\)/);
  assert.match(qsInitSource, /landing\.classList\.remove\('qs-hidden', 'qs-navigating'\)/);
  assert.match(qsInitSource, /target\.closest\('#btnBackToLanding'\)/, 'delegation should support nested button content');
  assert.match(qsInitSource, /window\.matchMedia && window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(appSource, /handleAuthLogout\(\{ initialLoad: true \}\)/, 'an unauthenticated cold visit must not be treated as an explicit sign-out');
  assert.match(appSource, /if \(options\.initialLoad && !_explicitSignOut && !_authScreenIntent &&\s+!_pendingVerificationEmail && !_savedResetEmail &&\s+typeof window\.__qs_showLanding === 'function'\)\s*\{\s*window\.__qs_showLanding\(\);/,
    'cold visits should return to landing unless an interrupted verification/reset flow must resume');
});

test('landing Marketplace navigation remains visible and compact styles override base styles on mobile', () => {
  assert.match(indexHtml, /<a class="ql-nav-browse" href="search\.html" aria-label="Browse marketplace">Market →<\/a>/,
    'top Marketplace link must remain beside Sign In');
  const mediaStart = indexHtml.lastIndexOf('/* Keep the top Marketplace link and auth actions visible on narrow phones.');
  const baseNav = indexHtml.lastIndexOf('#qs-landing .ql-nav-browse {');
  assert.ok(mediaStart > baseNav, 'responsive navigation overrides must follow base navigation styles');
  const mobileBlock = indexHtml.slice(mediaStart, indexHtml.indexOf('</style>', mediaStart));
  assert.doesNotMatch(mobileBlock, /ql-nav-browse[^}]*display:\\s*none|display:\\s*none[^}]*ql-nav-browse/,
    'do not hide Marketplace at small viewport widths');
  assert.match(mobileBlock, /@media \(max-width: 520px\)/);
  assert.match(indexHtml, /\.ql-nav-browse\s*\{[^}]*flex:\s*0 0 auto/s,
    'the top Marketplace link must not shrink out of view');
  assert.match(indexHtml, /\.ql-nav-signin,[\s\S]{0,100}\.ql-nav-signup\s*\{\s*flex-shrink:\s*0;/,
    'Sign In and Sign Up must retain their own visible width');
});

test('landing Back restoration clears the fade class and keeps its CSP hash valid', () => {
  assert.match(indexHtml, /window\.addEventListener\('pageshow', function \(\) \{[\s\S]*?landing\.classList\.remove\('qs-navigating'\)/,
    'pages restored from the back-forward cache must not remain faded out');
  const inlineScripts = Array.from(indexHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi), match => match[1]);
  const transitionScript = inlineScripts.find(script =>
    script.includes('document.querySelectorAll(\'a[href="search.html"]\')'));
  assert.ok(transitionScript, 'marketplace transition script should remain inline and discoverable');
  const digest = crypto.createHash('sha256').update(transitionScript).digest('base64');
  assert.ok(indexHtml.includes("'sha256-" + digest + "'"),
    'CSP must allow the exact updated marketplace transition script hash');
});

test('marketplace browse tabs stay pinned below the header while the category/search rail scrolls away', () => {
  const bar = marketHtml.match(/#main-tab-bar\s*\{([^}]+)\}/);
  assert.ok(bar, 'marketplace Products / Active Stores tab bar must remain present');
  assert.match(bar[1], /position:\s*sticky/);
  assert.match(bar[1], /top:\s*60px/);
  assert.match(bar[1], /z-index:\s*150/);
  assert.match(bar[1], /background:\s*var\(--bg\)/);
});

test('marketplace product detail keeps its image and vendor choices compact without clipping a multi-vendor list', () => {
  const detail = marketHtml.match(/#state-detail\s*\{([^}]+)\}/);
  const image = marketHtml.match(/#state-detail \.detail-image-wrap\s*\{([^}]+)\}/);
  const meta = marketHtml.match(/#state-detail \.detail-meta\s*\{([^}]+)\}/);
  const list = marketHtml.match(/#state-detail \.vendor-list\s*\{([^}]+)\}/);
  const footer = marketHtml.match(/#state-detail:not\(\[hidden\]\) ~ \.qs-footer\s*\{([^}]+)\}/);
  assert.ok(detail && image && meta && list && footer, 'compact detail layout rules must exist');
  assert.match(image[1], /aspect-ratio:\s*16\/10/);
  assert.match(image[1], /max-height:\s*260px/);
  assert.match(meta[1], /margin:\s*0 0 13px/);
  assert.match(list[1], /gap:\s*10px/);
  assert.match(footer[1], /margin-top:\s*18px/);
  assert.doesNotMatch(marketHtml, /#vendor-list\s*\{[^}]*max-height|#vendor-list\s*\{[^}]*overflow:\s*hidden/);
});

test('marketplace product handoff seeds a store-scoped cart and exposes review, checkout, and continue-shopping actions', () => {
  assert.ok(catalogSource.includes("CART_KEY = 'qs_cart_v2:' + String(storeId"),
    'cart storage must remain scoped to one vendor/store');
  const handoffStart = catalogSource.indexOf('// ── Deep link: auto-open product detail if ?pid= is present ──');
  const handoffEnd = catalogSource.indexOf('})();', handoffStart);
  const handoff = catalogSource.slice(handoffStart, handoffEnd);
  assert.ok(handoff.includes('cartAdd(_target)'), 'the selected marketplace product must be added to the cart');
  assert.ok(handoff.indexOf('cartAdd(_target)') < handoff.indexOf('openDetailOverlay(_target'),
    'seed cart before opening details');
  assert.doesNotMatch(handoff, /setTimeout\(/,
    'deep-linked product details must open before the catalog grid can paint');
  assert.ok(catalogSource.includes("id = 'cat-market-cart-btn'"));
  assert.ok(catalogSource.includes("addBtn.id = 'cat-detail-add-btn'"));
  assert.ok(catalogSource.includes("addBtn.textContent = 'Checkout'"));
  assert.ok(catalogSource.includes("addBtn.addEventListener('click', function ()"));
  assert.doesNotMatch(catalogSource, /checkoutTopBtn/,
    'checkout belongs in the product-detail purchase area, not beside the Back button');
  assert.ok(catalogSource.includes("keepShoppingBtn.title = 'Browse more products from this same store'"));
  assert.ok(catalogSource.includes("id = 'cat-detail-keep-shopping'"));
  assert.ok(catalogSource.includes("id = 'cat-continue-shopping'"));
  assert.ok(catalogSource.includes('Cart is for this store only'));
});

test('catalog routes do not inherit landing history ownership from the hidden landing DOM', () => {
  assert.ok(qsInitSource.includes("var isCatalog = params.has('store') || params.has('token') || !!cleanPublicSlug;"));
  assert.ok(qsInitSource.includes("if (!isCatalog && document.getElementById('qs-landing')) {"),
    'catalog pages contain landing markup but must not register its auth/landing popstate handler');
});

test('marketplace-origin native Back returns without revealing the vendor catalog grid', () => {
  const start = catalogSource.indexOf('// Close on Android back gesture (popstate)');
  const end = catalogSource.indexOf("document.getElementById('qs-catalog').appendChild(overlay);", start);
  const handler = catalogSource.slice(start, end);
  assert.ok(handler.includes("window.location.replace(MARKET_RETURN_URL || '/search.html')"));
  assert.doesNotMatch(handler, /if \(returnMode === 'market'\) \{\s*closeDetailOverlay\(\);/,
    'redirect to marketplace before closing the overlay to avoid exposing the underlying vendor grid');
  assert.ok(handler.includes("marketAction === 'keep-shopping'"));
  assert.ok(handler.includes("marketAction === 'checkout'"));
});

test('marketplace detail Back pops its existing history entry and invalidates stale product requests', () => {
  const start = marketHtml.indexOf('function goBack() {');
  const end = marketHtml.indexOf('detailBack.addEventListener', start);
  const goBackSource = marketHtml.slice(start, end);
  assert.ok(goBackSource.includes('history.state.qsMarketProductEntry'));
  assert.ok(goBackSource.includes('history.back()'));
  assert.ok(goBackSource.includes('_navSeq += 1'));
  assert.doesNotMatch(goBackSource, /navigate\(params, false\)/,
    'Back must not push another listing entry that lets phone Back reopen the detail');
  assert.ok(marketHtml.includes('productEntryState.qsMarketProductEntry = true;'));
  assert.ok(marketHtml.includes("initialMarketState.qsMarketDepth = 0;"));
  const inlineScripts = Array.from(marketHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi), match => match[1]);
  const routerScript = inlineScripts.find(script => script.includes('function navigate(params, replace)'));
  assert.ok(routerScript, 'marketplace router script should be discoverable');
  const digest = crypto.createHash('sha256').update(routerScript).digest('base64');
    assert.ok(marketHtml.includes("'sha256-" + digest + "'"),
    'CSP must allow the exact marketplace router script hash; computed hash: sha256-' + digest);
});

test('market freshness does not re-route an already-open product detail', () => {
  const start = marketHtml.indexOf('function scheduleMarketRefresh(reason) {');
  const end = marketHtml.indexOf('function wireMarketFreshness()', start);
  const source = marketHtml.slice(start, end);
  assert.ok(source.includes("if (getParams().has('product'))"));
  assert.ok(source.includes("_marketRefreshDeferred = true;"));
  assert.ok(source.indexOf("getParams().has('product')") < source.indexOf("routeFromURL();"));
  assert.ok(source.includes('invalidateMarketCaches();'));
  assert.ok(source.includes('clearTimeout(_marketRefreshTimer);'));
});
 
test('signup sends at most one request and does not fake OTP success for existing accounts', () => {
  assert.match(appSource, /let signupInFlight = false;/);
  assert.match(appSource, /if \(signupInFlight\) return;/);
  const signupStart = appSource.indexOf("const signupForm = $('signupForm');");
  const signupEnd = appSource.indexOf("const btnSendReset = $('btnSendReset');", signupStart);
  const signupHandler = appSource.slice(signupStart, signupEnd);
  assert.ok(signupHandler.indexOf("if (!name)") < signupHandler.indexOf("signupInFlight = true;"),
    'invalid name must not permanently lock the signup submit guard');
  assert.ok(signupHandler.indexOf("if (!validateEmail(email))") < signupHandler.indexOf("signupInFlight = true;"),
    'invalid email must remain correctable and retryable');
  assert.ok(signupHandler.indexOf("if (pass !== passConfirm)") < signupHandler.indexOf("signupInFlight = true;"),
    'password validation must run before locking signup submission');
  assert.match(appSource, /btnSignupSubmit\.addEventListener\('click', handleSignupSubmit\)/,
    'the signup button is type=button inside a div and needs an explicit click handler');
  assert.match(appSource, /if \(e\.key === 'Enter'\) \{\s*e\.preventDefault\(\);\s*handleSignupSubmit\(e\);/,
    'Enter should call the same guarded signup handler');
  assert.doesNotMatch(appSource, /signupForm\.addEventListener\('submit', handleSignupSubmit\)/,
    'signupForm is not a native form and cannot emit the expected submit event');
  assert.match(appSource, /Array\.isArray\(returnedUser\.identities\) && returnedUser\.identities\.length === 0/,
    'Supabase empty identities response must not be treated as a new account');
  assert.match(appSource, /returnedUser\.email_confirmed_at/);
  assert.match(appSource, /returnedUser\.confirmed_at/);
  assert.match(appSource, /already registered or verified/);
});

test('admin account filters use unique DOM IDs and do not mislabel unknown payments', () => {
  assert.equal(countMatches(adminHtml, /id="filters"/g), 1, 'there must be one filter section');
  for (const id of ['status-filter', 'created-from', 'created-to', 'account-search', 'filter-summary']) {
    assert.equal(countMatches(adminHtml, new RegExp('id="' + id + '"', 'g')), 1, id + ' must be unique');
  }
  assert.match(adminHtml, /placeholder="Search store, owner, email, phone or ID/);
  assert.match(adminHtml, /id="filters" aria-label="Filter accounts" hidden/);
  assert.match(adminHtml, /\[v\.business_name, v\.name, v\.email, v\.phone_number, v\.id\]/);
  assert.doesNotMatch(adminHtml, /Never paid/);
  assert.match(adminHtml, /v\.has_payment_claim !== false/);
  assert.match(adminHtml, /Object\.assign\(vendor, data\.patch \|\| \{\}\);[\s\S]*?applyFilters\(\);[\s\S]*?updateStats\(\);/);
  assert.match(adminHtml, /created\.getFullYear\(\)/);
  assert.equal(countMatches(adminHtml, /addMeta\('Created '/g), 1, 'creation timestamp should appear once per card');
});

test('admin API keeps profiles visible when payment claims are absent or unavailable', () => {
  assert.match(adminApiSource, /async function fetchPaymentClaims\(\)/);
  assert.match(adminApiSource, /const vendors = \(profiles \|\| \[\]\)\.map\(p => \(\{/);
  assert.match(adminApiSource, /has_payment_claim: claimsResult\.available \? Boolean\(latestClaimByUser\[p\.id\]\) : null/);
  assert.match(adminApiSource, /fetchProfilePhoneNumbers\(\)/);
  assert.match(adminApiSource, /phone_number: phoneMap\[p\.id\] \|\| p\.phone_number \|\| ''/);
  assert.match(adminApiSource, /paymentClaimsAvailable: claimsResult\.available/);
});


test('transient sync failures are classified for retry instead of being treated as authoritative rejection', () => {
  assert.match(indexedDbSyncSource, /function isTransientSyncError\(error\)/);
  assert.match(indexedDbSyncSource, /status === 408 \|\| status === 425 \|\| status === 429 \|\| status >= 500/);
  assert.match(indexedDbSyncSource, /message\.indexOf\('failed to fetch'\)/);
  assert.match(indexedDbSyncSource, /retryable: transientFailures\.length > 0/);
  assert.match(appSource, /pendingResult\.retryable/);
  assert.match(appSource, /saved on this device\. We couldn’t reach the cloud, so we’ll try again later\./);
});

test('cloud acknowledgement remains authoritative while stale pulls are ignored', () => {
  assert.match(appSource, /localServerMs != null && cloudServerMs != null && cloudServerMs < localServerMs/);
  assert.match(appSource, /if \(pendingProductIds\.has\(p\.id\)\) return;/);
  assert.match(indexedDbSyncSource, /server_updated_at/);
  assert.match(indexedDbSyncSource, /server_updated_at/);
  assert.match(indexedDbSyncSource, /updateProduct\(appliedRow\.id, serverPatch\)/);
});

test('product state is not mutated unless its durable offline queue write succeeds', () => {
  assert.match(inventorySource, /async function queueProductMutationBeforeApply/);
  assert.match(inventorySource, /await queueProductMutationBeforeApply\(syncType, queuedProduct/);
  assert.match(inventorySource, /Product was not saved because its offline sync queue could not be persisted/);
  const queueCall = inventorySource.indexOf('await queueProductMutationBeforeApply(syncType, queuedProduct');
  const addMutation = inventorySource.indexOf('app().addProduct(product)', queueCall);
  const editMutation = inventorySource.indexOf('app().updateProduct(editingId', queueCall);
  assert.ok(queueCall >= 0 && addMutation > queueCall && editMutation > queueCall);
  assert.match(indexedDbSyncSource, /Offline — push not completed; changes remain queued/);
});

test('application inventory module parses without syntax errors', () => {
  const vm = require('node:vm');
  assert.doesNotThrow(() => new vm.Script(inventorySource, { filename: 'inventory.js' }),
    'inventory.js syntax');
});

test('application and admin scripts parse without syntax errors', () => {
  const vm = require('node:vm');
  new vm.Script(appSource, { filename: 'appss.js' });
  new vm.Script(qsInitSource, { filename: 'qs-init.js' });
  assert.doesNotThrow(() => new vm.Script(adminApiSource), 'api/admin.js syntax');
  const inlineScripts = Array.from(adminHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi))
    .filter(match => !/\bsrc\s*=/.test(match[1]) && match[2].trim());
  assert.equal(inlineScripts.length, 1, 'expected one inline admin script');
  assert.doesNotThrow(() => new vm.Script(inlineScripts[0][2]), 'admin.html inline script syntax');
});

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://supabase.test';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'test-service-key';
process.env.ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || 'regression-test-token';
const adminHandler = require('../api/admin.js');

function fakeResponse(statusCode, payload) {
  return {
    ok: statusCode >= 200 && statusCode < 300,
    status: statusCode,
    json: async () => payload,
    text: async () => typeof payload === 'string' ? payload : JSON.stringify(payload)
  };
}

async function invokeGetVendors(claimsResponse) {
  const originalFetch = global.fetch;
  const profiles = [
    { id: 'vendor-with-claim', business_name: 'Claim Store', name: 'Claim Owner', is_active: false, is_founder: false, created_at: '2026-10-01T10:00:00Z' },
    { id: 'vendor-without-claim', business_name: 'No Claim Store', name: 'No Claim Owner', is_active: false, is_founder: false, created_at: '2026-10-02T10:00:00Z' }
  ];
  global.fetch = async url => {
    if (url.includes('/rest/v1/rpc/admin_login_rate_limit')) return fakeResponse(200, [{ blocked: false, retry_after_seconds: 0, failure_count: 0 }]);
    if (url.includes('/rest/v1/rpc/admin_get_vendors')) return fakeResponse(200, profiles);
    if (url.includes('/auth/v1/admin/users')) return fakeResponse(200, { users: [] });
    if (url.includes('/rest/v1/payment_claims')) return claimsResponse;
    throw new Error('Unexpected mocked URL: ' + url);
  };

  const response = {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; }
  };
  try {
    await adminHandler({
      method: 'POST',
      headers: { origin: 'https://quickshop.test', 'x-real-ip': '203.0.113.9', 'x-admin-token': process.env.ADMIN_PASSWORD_HASH },
      body: { action: 'get_vendors' }
    }, response);
    return response;
  } finally {
    global.fetch = originalFetch;
  }
}

test('admin API preserves vendors with no payment claim', async () => {
  const claims = [
    { user_id: 'vendor-with-claim', status: 'pending', claim_kind: 'activation', amount_ngn: 1500, claimed_at: '2026-10-03T10:00:00Z', updated_at: '2026-10-03T10:00:00Z', reviewed_at: null }
  ];
  const response = await invokeGetVendors(fakeResponse(200, claims));
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.paymentClaimsAvailable, true);
  assert.equal(response.body.vendors.length, 2);
  assert.equal(response.body.vendors.find(v => v.id === 'vendor-with-claim').payment_claim.status, 'pending');
  assert.equal(response.body.vendors.find(v => v.id === 'vendor-without-claim').has_payment_claim, false);
});

test('admin API keeps all vendors visible and marks claim state unavailable on claim-query failure', async () => {
  const response = await invokeGetVendors(fakeResponse(503, { message: 'claims temporarily unavailable' }));
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.paymentClaimsAvailable, false);
  assert.equal(response.body.vendors.length, 2);
  assert.equal(response.body.vendors.find(v => v.id === 'vendor-without-claim').has_payment_claim, null);
});


test('referral payout cycles exclude reserved and paid referrals and use the atomic payout RPC', () => {
  const start = appSource.indexOf('// ── Referral dashboard — async, non-blocking');
  const end = appSource.indexOf('// ── End referral dashboard', start);
  assert.ok(start >= 0 && end > start, 'referral dashboard boundaries must exist');
  const dashboard = appSource.slice(start, end);

  assert.match(dashboard, /from\('referral_payout_items'\)[\s\S]*?select\('referral_id'\)/);
  assert.match(dashboard, /r\.status === 'earned' && !reservedIds\.has\(r\.id\)/);
  assert.match(dashboard, /const cycleCount = Math\.min\(eligibleCount, MILESTONE\)/);
  assert.match(dashboard, /nextBatchAmount === 5000/);
  assert.match(dashboard, /Request Payout — ₦5,000/);
  assert.match(dashboard, /rpc\('qs_request_referral_payout_v2'/);
  assert.match(dashboard, /p_client_request_id: clientRequestId/);
  assert.doesNotMatch(dashboard, /from\('payout_requests'\)/, 'do not use the legacy payout table for new referral requests');
  assert.doesNotMatch(dashboard, /\.from\('referrals'\)\s*\.insert/, 'referrals must not be recreated or deleted to reset a cycle');
});

test('payout request activity is idempotent and survives a temporary cloud-log failure', () => {
  const start = appSource.indexOf('// ── Referral dashboard — async, non-blocking');
  const end = appSource.indexOf('// ── End referral dashboard', start);
  const dashboard = appSource.slice(start, end);
  assert.match(dashboard, /const logId = 'payoutreq_' \+ String\(batch\.id\)\.replace\(\/-\/g, ''\)/);
  assert.match(dashboard, /action: 'Payout requested'/);
  assert.match(dashboard, /from\('audit_logs'\)\.upsert\(logRow/);
  assert.match(dashboard, /state\.logs\.unshift\(\{/);
  assert.match(dashboard, /for \(const batch of batches\)[\s\S]*?ensurePayoutActivityLog\(batch\)/,
    'dashboard should retry missing activity-log writes from payout history');
  assert.match(dashboard, /Referrals included in a payout request are reserved and do not count toward your next cycle/);
});


test('referral payout dashboard reports database permission failures accurately and retains read grants', () => {
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261027174600_grant_vendor_referral_payout_reads.sql'), 'utf8');
  assert.match(appSource, /e\.code === '42501'/);
  assert.match(appSource, /Referral payout access is not configured correctly/);
  assert.doesNotMatch(appSource, /Could not load referral data\. Check your connection/);
  assert.match(migration, /GRANT SELECT ON TABLE public\.referral_payout_items TO authenticated/i);
  assert.match(migration, /GRANT SELECT ON TABLE public\.referral_payout_batches TO authenticated/i);
});
 
test('sale RPC assigns stock result by returned columns, not mutation rowtype', () => {
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261201114000_fix_record_sale_stock_result_assignment.sql'), 'utf8');
  assert.match(migration, /v_resulting_qty integer/);
  assert.match(migration, /v_server_updated_at timestamptz/);
  assert.match(migration, /select stock\.resulting_qty, stock\.server_updated_at/);
  assert.match(migration, /into v_resulting_qty, v_server_updated_at/);
  assert.doesNotMatch(migration, /v_stock public\.product_stock_mutations_v3%rowtype/);
  assert.doesNotMatch(migration, /select \* into v_stock/);
});
 
test('admin referral payout dashboard prioritizes active stores and provides independent queue filters', () => {
  assert.match(adminHtml, /id="payout-section"/);
  assert.match(adminHtml, /id="payout-view-filter"/);
  assert.doesNotMatch(adminHtml, /id="payout-search"/);
  assert.match(adminHtml, /option value="priority">Priority queue/);
  assert.match(adminHtml, /option value="outstanding">Outstanding requests/);
  assert.match(adminHtml, /v\.is_active === true/);
  assert.match(adminHtml, /if \(v\.activeBatch\) return 0/);
  assert.match(adminHtml, /Outstanding requests remain visible until resolved/);
  assert.match(adminHtml, /payout-view-filter'\)\.addEventListener\('change',\s*renderReferralPayouts/);
  assert.match(adminHtml, /account-search'\)\.addEventListener\('input'/);
  assert.doesNotMatch(adminHtml, /id="payout-search"/);
  assert.match(adminHtml, /id="payout-overlay"/);
  assert.match(adminHtml, /if\(e\.key==='Tab'\)/);
  assert.match(adminHtml, /window\.addEventListener\('popstate'/);
  assert.match(adminHtml, /history\.pushState\(\{qsReferralQueue:true\}/);
  assert.match(adminHtml, /function renderActivationAttention/);
  assert.match(adminHtml, /id="payout-open-btn"/);
  assert.match(adminHtml, /pending-activation/);
  assert.match(adminHtml, /updateAttentionBadge/);
  assert.match(adminHtml, /vendor-referral-summary/);
  assert.match(adminHtml, /Approaching \(7–9\)/);
  assert.match(adminHtml, /Request account details · WhatsApp/);
  assert.match(adminHtml, /Please reply with your bank name, account name, and account number/);
  assert.match(adminHtml, /apiCall\('request_payout_details'/);
  assert.match(adminHtml, /apiCall\('request_vendor_payout_details'/);
  assert.match(adminHtml, /v\.eligibleCount >= 7/);
  assert.match(adminHtml, /latestDetailsRequest/);
  assert.match(adminHtml, /apiCall\('mark_payout_paid'/);
    assert.match(adminHtml, /eligibleCount >= 10 && counts.eligibleAmount === 5000 && !activeBatch/);
  assert.match(adminHtml, /items\.forEach\(function\(item\) \{ reserved\[item\.referral_id\] = true; \}\)/);
});

test('admin payout API protects state transitions and records activity', () => {
  assert.match(adminApiSource, /action === 'get_referral_payouts'/);
  assert.match(adminApiSource, /action === 'request_vendor_payout_details'/);
  assert.match(adminApiSource, /WhatsApp account-details request initiated before payout batch existed/);
  assert.match(adminApiSource, /action === 'request_payout_details'/);
  assert.match(adminApiSource, /status: 'details_requested', details_requested_at: requestedAt/);
  assert.match(adminApiSource, /action === 'mark_payout_paid'/);
  assert.match(adminApiSource, /status: 'paid', paid_at: now/);
  assert.match(adminApiSource, /Payout details requested/);
  assert.match(adminApiSource, /Referral payout paid/);
  assert.match(adminApiSource, /batch\.status === 'cancelled'/);
  assert.match(adminApiSource, /items\.length !== Number\(batch\.referral_count\)/);
  assert.match(adminApiSource, /fetchAllRows\(path\)/);
});


test('landing/auth history restores screens on browser Back and Forward without colliding with vendor tab history', () => {
  assert.match(qsInitSource, /function mergeScreenState\(screen\)/);
  assert.match(qsInitSource, /next\.qsScreen = screen/);
  assert.match(qsInitSource, /window\.history\.pushState\(mergeScreenState\('auth'\)/,
    'opening auth must create a same-document history entry');
  assert.match(qsInitSource, /el\.addEventListener\('click', function \(\) \{ showAuth\(false, true\); \}\)/,
    'Sign In click must not pass its Event object and must explicitly select the login form');
  assert.match(qsInitSource, /window\.__QS_APP\.showLoginForm\(\)/,
    'the landing Sign In CTA must use the app-owned canonical login form transition');
  assert.match(appSource, /showLoginForm,/,
    'the auth mode transition must be available to the landing bootstrap');
  assert.doesNotMatch(qsInitSource, /el\.addEventListener\('click', showAuth\)/,
    'a direct showAuth listener would accidentally treat the click Event as a history restoration');
  assert.match(qsInitSource, /window\.addEventListener\('popstate', function \(event\)/,
    'system/browser Back and Forward must restore landing/auth screens');
  assert.match(qsInitSource, /if \(screen === 'auth'\) \{\s*showAuth\(true\)/,
    'Forward to the auth entry must restore auth without pushing a duplicate entry');
  assert.match(qsInitSource, /if \(screen === 'landing' \|\| authIsVisible\) \{\s*showLandingNow\(\)/,
    'Back from auth must restore the landing screen even if history state is missing');
  assert.match(qsInitSource, /event\.stopImmediatePropagation\(\)/,
    'auth/landing history must not be overridden by the vendor app tab popstate handler');
  const homeStart = qsInitSource.indexOf("target.closest('#btnBackToLanding')");
  const homeEnd = qsInitSource.indexOf('// Scroll-reveal', homeStart);
  const homeHandler = qsInitSource.slice(homeStart, homeEnd);
  assert.match(homeHandler, /window\.__qs_showLanding\(\)/,
    'the auth Home button must invoke the canonical landing transition immediately');
  assert.doesNotMatch(homeHandler, /window\.history\.back\(\)/,
    'Home must not depend on a prior landing entry after explicit sign-out');
});


test('landing Sign In resets Sign Up mode without clearing interrupted OTP or password-reset flow', () => {
  assert.match(qsInitSource, /function showAuth\(fromHistory, forceLogin\)/);
  assert.match(qsInitSource, /var hasPendingAuthFlow = body\.classList\.contains\('qs-auth-pending'\)/);
  assert.match(qsInitSource, /if \(forceLogin && !hasPendingAuthFlow\)/,
    'only an explicit Sign In CTA may switch to login, never an interrupted verification/reset screen');
  assert.match(appSource, /localStorage\.setItem\('qs_pending_verification_email', _verificationEmail\)/);
  assert.match(appSource, /localStorage\.setItem\('qs_pending_reset_email', _pendingResetEmail\)/);
  assert.match(appSource, /_pendingVerificationEmail = \(localStorage\.getItem\('qs_pending_verification_email'\)/);
  assert.match(appSource, /_savedResetEmail = \(localStorage\.getItem\('qs_pending_reset_email'\)/);
  assert.match(appSource, /showVerificationNotice\(_pendingVerificationEmail\)/);
  assert.match(appSource, /showResetVerifyForm\(_savedResetEmail\)/);
});

test('marketplace product-detail quantity controls synchronize the already-seeded cart immediately', () => {
  const minusAt = catalogSource.indexOf("minusBtn.addEventListener('click'");
  const plusAt = catalogSource.indexOf("plusBtn.addEventListener('click'", minusAt);
  const addAt = catalogSource.indexOf("// Checkout commits the selected product", plusAt);
  const detailQtyHandlers = catalogSource.slice(minusAt, addAt);
  assert.equal(
    countMatches(detailQtyHandlers, /cart\.has\(_detailProduct\.id\)\) cartSetQty\(_detailProduct\.id, _detailQty\)/g),
    2,
    'both decrease and increase controls must update the store-scoped cart immediately when the selected item is already in it'
  );
  assert.match(catalogSource, /_detailQty = cart\.has\(product\.id\) \? \(cart\.get\(product\.id\)\.qty \|\| 1\) : 1/,
    'opening detail must hydrate the selector from the cart quantity');
});

test('marketplace deep-link detail opens without revealing the vendor catalog during the slide transition', () => {
  assert.match(catalogSource, /if \(_detailReturnMode === 'market' && !alreadyOpen\)/);
  assert.match(catalogSource, /overlay\.style\.transition = 'none'/);
  assert.match(catalogSource, /void overlay\.offsetHeight/);
  assert.match(catalogSource, /requestAnimationFrame\(function \(\) \{\s*if \(overlay\.isConnected\) overlay\.style\.transition = ''/);
  const handoffStart = catalogSource.indexOf('// ── Deep link: auto-open product detail if ?pid= is present ──');
  const handoffEnd = catalogSource.indexOf('})();', handoffStart);
  const handoff = catalogSource.slice(handoffStart, handoffEnd);
  assert.ok(handoff.indexOf('openDetailOverlay(_target') >= 0);
  assert.doesNotMatch(handoff, /setTimeout\(/);
});


test('activation payment claim is persisted through the authenticated Supabase RPC', () => {
  assert.match(appSource, /qs_get_my_activation_status_v2/);
  assert.match(appSource, /qs_get_my_payment_claims_v2/);
  assert.match(appSource, /qs_submit_payment_claim_v2/);
  assert.match(appSource, /p_claim_kind: 'activation'/);
  assert.match(appSource, /p_client_request_id: makeClaimRequestId\(\)/);
  assert.match(appSource, /Payment claim submitted · Awaiting admin verification/);
  assert.match(appSource, /This only notifies QuickShop; it does not activate your store automatically/);
  assert.match(adminApiSource, /payment_claims\?select=user_id,status,claim_kind,amount_ngn,claimed_at/);
  assert.match(adminApiSource, /claim_kind=eq\.activation/, 'activation review must not count unrelated payment-claim types');
});

test('referral short links resolve through /r/:code and attribution metadata is preserved', () => {
  const vercel = fs.readFileSync(path.join(root, 'vercel.json'), 'utf8');
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261029064612_activation_claim_and_referral_attribution.sql'), 'utf8');
  assert.match(vercel, /"source": "\/r\/:code\(\[0-9a-fA-F\]\{16\}\)"/);
  assert.match(vercel, /"destination": "\/\?ref=:code"/);
  assert.match(appSource, /_pathMatch = window\.location\.pathname\.match/);
  assert.match(appSource, /qs_pending_referral/);
  assert.match(migration, /referral_source = 'referral_link'/);
  assert.match(migration, /referral_attributed_at = now\(\)/);
  assert.match(adminApiSource, /referral_source: 'signup_metadata', referral_attributed_at: new Date\(\)\.toISOString\(\)/);
});

test('admin action queue includes only actionable payment claims and reviews the exact vendor', () => {
  assert.match(adminHtml, /status === 'pending-activation' && \(v\.is_active \|\| v\.is_founder \|\| !!v\.subscription_expires\)/);
  assert.match(adminHtml, /claimStatus==='pending'\|\|claimStatus==='rejected'/);
  assert.match(adminHtml, /'Payment claimed · Awaiting verification'/);
  assert.match(adminHtml, /'Claim rejected · Follow-up needed'/);
  assert.doesNotMatch(adminHtml, /'Awaiting payment claim'/);
  assert.match(adminHtml, /var activation=_vendors\.filter\(function\(v\)\{[\s\S]*?claimStatus==='pending'\|\|claimStatus==='rejected'[\s\S]*?\}\)\.length/);
  assert.match(adminHtml, /document\.getElementById\('account-search'\)\.value=v\.email\|\|v\.id/);
  assert.match(adminHtml, /cards\.find\(function\(candidate\)\{return candidate\.dataset\.id===v\.id;\}\)/);
  assert.match(adminHtml, /card\.scrollIntoView\(/);
  assert.match(adminHtml, /activate\.focus\(\{preventScroll:true\}\)/);
  assert.match(adminHtml, /positionFilterPopover/);
  assert.match(adminHtml, /position:fixed;z-index:450;display:grid/);
  assert.match(adminHtml, /document\.addEventListener\('keydown',function\(event\)\{if\(event\.key==='Escape'/);
  assert.match(adminHtml, /function closeFilterPopover\(\)/);
  assert.match(adminHtml, /#payout-section\{[^}]*overflow-y:auto/);
  assert.doesNotMatch(adminHtml, /#payout-list\{overflow:auto/);
  assert.match(adminHtml, /return outstanding \|\| \(isActive && \(v\.ready \|\| v\.eligibleCount >= 10\)\)/);
  assert.match(adminHtml, /Open action queue/);
});


test('semantic brand and money tokens exist in both dark and light themes', () => {
  const lightStart = styleSource.indexOf('[data-theme="light"]');
  assert.ok(lightStart > 0, 'light theme token block must exist');
  const darkBlock = styleSource.slice(styleSource.indexOf(':root,'), lightStart);
  const lightEnd = styleSource.indexOf('\n}', lightStart);
  assert.ok(lightEnd > lightStart, 'light theme token block must close');
  const lightBlock = styleSource.slice(lightStart, lightEnd);
  for (const token of ['brand', 'brand-hover', 'brand-text', 'brand-text-strong', 'money-fill', 'money-fill-hover', 'money-text']) {
    const pattern = new RegExp('--' + token + '\\s*:');
    assert.match(darkBlock, pattern, 'dark theme is missing --' + token);
    assert.match(lightBlock, pattern, 'light theme is missing --' + token);
  }
});

test('cyan is not used as a button or component background', () => {
  const combined = styleSource + '\n' + indexHtml + '\n' + appSource;
  for (const line of combined.split('\n')) {
    if (/background(?:-color)?\s*:/i.test(line)) {
      assert.doesNotMatch(line, /var\(\s*--accent-cyan\s*\)/, 'cyan background remains: ' + line.trim());
    }
  }
});


test('generic success and online states use brand while money balance uses money tokens', () => {
  assert.match(appSource, /success: \{ icon: '✓', accent: 'var\(--brand-text\)'/);
  assert.match(appSource, /\.qs-sp-badge\.online \{[\s\S]*?color: var\(--brand-text\)/);
  assert.match(appSource, /\.qs-save-btn \{[\s\S]*?background: var\(--brand\)/);
  assert.match(appSource, /Available balance[\s\S]*?var\(--money-text\)/);
});

test('muted text opacity meets the documented dark and light contrast floors', () => {
  assert.match(styleSource, /--text-muted:\s*rgba\(244,244,245,0\.56\)/);
  assert.match(styleSource, /--text-muted:\s*rgba\(9,9,11,0\.60\)/);
  assert.match(styleSource, /--text-secondary:\s*rgba\(244,244,245,0\.72\)/);
  assert.match(styleSource, /--text-secondary:\s*rgba\(9,9,11,0\.72\)/);
});


test('Add/Edit Product uses a dedicated full-screen workspace and preserves the shared form', () => {
  assert.match(indexHtml, /id="addFormMount"/);
  assert.match(indexHtml, /id="addProductWorkspace" class="full-screen-modal add-product-workspace"/);
  assert.match(indexHtml, /id="addProductWorkspaceContent"/);
  assert.match(indexHtml, /id="closeAddProductWorkspaceBtn"[^>]*aria-label="Back to Inventory"/);
  for (const id of ['invId','invName','invBarcode','invPrice','invCost','invQty','invCategory','invDesc','invImg','invImg2','invImgBoth','addProductBtn','cancelProductBtn']) {
    assert.match(indexHtml, new RegExp('id="' + id + '"'), 'shared form field missing: ' + id);
  }
  const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  assert.match(inventorySource, /content\.appendChild\(addForm\)/);
  assert.match(inventorySource, /mount\.appendChild\(addForm\)/);
  assert.match(styleSource, /\.add-product-workspace-content/);
});


test('Add Product draft lifecycle prevents phantom drafts and cancels stale autosaves', () => {
  assert.match(indexHtml, /id="addProductDraftPrompt"/);
  assert.match(indexHtml, /id="resumeAddProductDraftBtn"/);
  assert.match(indexHtml, /id="discardAddProductDraftBtn"/);
  const source = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  assert.match(source, /ADD_PRODUCT_DRAFT_PREFIX \+ u\.id/);
  assert.match(source, /localStorage\.setItem\(key, JSON\.stringify\(\{ version: 2, savedAt: Date\.now\(\), fields \}\)\)/);
  assert.match(source, /\[1, 2\]\.includes\(draft\.version\)/, 'version 1 drafts remain readable after the version 2 image-reference format');
  assert.match(source, /function restoreAddProductDraft/);
  assert.match(source, /function cancelAddProductDraftSave\(\)/);
  assert.match(source, /function isAddProductWorkspaceOpen\(\)/);
  assert.match(source, /function hasMeaningfulAddProductDraft\(fields\)/);
  assert.match(source, /if \(!hasMeaningfulAddProductDraft\(draft\.fields\)\)/);
  assert.match(source, /localStorage\.removeItem\(key\);[\s\S]*?return null;/);
  const hideStart = source.indexOf('  function hideAddForm() {');
  const hideEnd = source.indexOf('  function populateCategoryDropdown() {', hideStart);
  assert.ok(hideStart >= 0 && hideEnd > hideStart, 'hideAddForm must remain a distinct function');
  const hideSource = source.slice(hideStart, hideEnd);
  assert.match(hideSource, /if \(!workspace \|\| workspace\.style\.display === 'none' \|\|/);
  assert.ok(hideSource.indexOf('return;') < hideSource.indexOf('const draftWasSaved'),
    'closed-workspace cleanup must return before any draft save');
  assert.match(hideSource, /cancelAddProductDraftSave\(\)/);
  const removeStart = source.indexOf('  function removeAddProductDraft() {');
  const removeEnd = source.indexOf('  function restoreAddProductDraft(', removeStart);
  assert.match(source.slice(removeStart, removeEnd), /cancelAddProductDraftSave\(\)/,
    'discard and successful creation must cancel pending autosaves before removing storage');
  assert.match(source, /return true;[\s\S]*?Draft restored/);
  assert.match(styleSource, /\.add-product-draft-prompt/);
});

test('Add Product workspace title reads edit state through the inventory bridge', () => {
  const source = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const start = source.indexOf('  function showAddForm() {');
  const end = source.indexOf('  function hideAddForm() {', start);
  assert.ok(start >= 0 && end > start, 'showAddForm must remain a distinct function');
  const showAddFormSource = source.slice(start, end);
  assert.match(showAddFormSource, /getEditingProductId\(\)/,
    'workspace title and draft visibility must use the inventory bridge getter');
  assert.doesNotMatch(showAddFormSource, /\beditingProductId\b/,
    'inventory.js must not reference appss.js private editingProductId state');
});

test('Add Product Back confirms only a successfully persisted draft', () => {
  const source = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const saveStart = source.indexOf('  function saveAddProductDraft() {');
  const saveEnd = source.indexOf('  function scheduleAddProductDraftSave() {', saveStart);
  const hideStart = source.indexOf('  function hideAddForm() {');
  const hideEnd = source.indexOf('  function populateCategoryDropdown() {', hideStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart, 'draft save function must exist');
  assert.ok(hideStart >= 0 && hideEnd > hideStart, 'draft hide function must exist');
  const saveSource = source.slice(saveStart, saveEnd);
  const hideSource = source.slice(hideStart, hideEnd);
  assert.match(saveSource, /return true;/, 'save must report successful local persistence');
  assert.match(saveSource, /return false;/, 'save must report unsuccessful or empty persistence');
  assert.match(hideSource, /const draftWasSaved = !getEditingProductId\(\) && saveAddProductDraft\(\);/);
  assert.match(hideSource, /if \(draftWasSaved\) toast\('Your progress has been saved on this device\.', 'success'\);/);
});


test('global toast stays above every CSS overlay, including the Add Product workspace', () => {
  const toastZIndex = Number((appSource.match(/zIndex:\s*'(\d+)'/) || [])[1]);
  const overlayZIndexes = Array.from(styleSource.matchAll(/z-index:\s*(\d+)/g), match => Number(match[1]));
  assert.ok(Number.isFinite(toastZIndex), 'global toast must declare a numeric stacking level');
  assert.ok(overlayZIndexes.length > 0, 'overlay stacking levels must be discoverable');
  assert.ok(
    toastZIndex > Math.max(...overlayZIndexes),
    'global toast must render above every CSS overlay'
  );
});

test('Add Product creation and edit paths provide explicit success feedback', () => {
  const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  assert.match(inventorySource, /Product saved on this device\. Publishing after sync completes\./);
  assert.match(inventorySource, /Product updated on this device\. Publishing after sync completes\./);
});


test('storefront freshness uses cache metadata and incremental product fetches instead of full catalogue refreshes', () => {
  assert.match(catalogSource, /CATALOG_CACHE_PREFIX = 'qs_catalog_cache_v1:'/, 'storefront cache must be versioned and scoped');
  assert.match(catalogSource, /async function fetchCatalogProductMeta[\s\S]*?from\('public_catalog_products'\)[\s\S]*?select\('id, updated_at, qty'\)/,
    'anonymous freshness probes must read compact metadata from the public view');
  assert.match(catalogSource, /async function fetchCatalogProductsByIds[\s\S]*?for \(var offset = 0; offset < ids\.length; offset \+= 100\)[\s\S]*?from\('public_catalog_products'\)[\s\S]*?\.in\('id', ids\.slice\(offset, offset \+ 100\)\)/,
    'all changed products must be fetched from the public view in complete batches of at most 100');
  assert.match(catalogSource, /updated_at: row\.updated_at \|\| null/,
    'changed-row cache entries must preserve their freshness timestamp');
  assert.doesNotMatch(catalogSource, /from\('products'\)/,
    'public storefront bootstrap and freshness paths must never fall back to the protected products table');
  assert.match(catalogSource, /return 'id, user_id, name, price, qty, category, image_url, image_url2, icon, description, updated_at'/,
    'changed-row projection must match the public view and exclude unavailable columns');
  assert.match(catalogSource, /var hasBootstrapProducts = Array\.isArray\(allProducts\) && allProducts\.length > 0;/,
    'only a non-empty full bootstrap catalogue may skip the first changed-ID fetch');
  assert.match(catalogSource, /if \(\(!Array\.isArray\(cachedMeta\) \|\| cachedMeta\.length === 0\) && hasBootstrapProducts\)/,
    'an empty cached catalogue must fetch products that appear after the cache was written');
  assert.match(catalogSource, /refreshCatalogIncrementallyWithRetry\(client, storeId, _catalogCacheInput/,
    'cached storefronts must use the bounded incremental freshness retry path');
  assert.ok(catalogSource.includes('async function refreshCatalogIncrementallyWithRetry') && catalogSource.includes('if (!result || !result.interrupted) return result;') && catalogSource.includes('return refreshCatalogIncrementally('),
    'only an explicitly interrupted freshness probe may trigger one bounded retry');
  const realtimeStart = catalogSource.indexOf("// ── Realtime subscription — live inventory updates ──");
  const realtimeEnd = catalogSource.indexOf(".subscribe(function(status)", realtimeStart);
  assert.ok(realtimeStart >= 0 && realtimeEnd > realtimeStart, 'storefront realtime block must remain intact');
  const realtimeBlock = catalogSource.slice(realtimeStart, realtimeEnd);
  assert.doesNotMatch(realtimeBlock, /fetchProducts\(\)\.then/,
    'one realtime product change must not trigger a full catalogue fetch');
  assert.match(realtimeBlock, /payload && payload\.new/,
    'realtime updates should apply the changed row directly when available');
  assert.match(realtimeBlock, /fetchCatalogProductsByIds\(client, storeId, \[changedId\]\)/,
    'incomplete realtime payloads may fall back to a single-product fetch only');
  assert.match(catalogSource, /writeCatalogCache\(_catalogCacheInput, storeId, profile, allProducts/,
    'updated storefront state must be persisted back to the scoped cache');
});


test('stale storefront snapshots revalidate entitlement and metadata without refreshing cache age prematurely', () => {
  assert.match(catalogSource, /CATALOG_CACHE_MAX_AGE = 30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(catalogSource, /CATALOG_CACHE_REVALIDATE_AFTER = 30 \* 60 \* 1000/);
  assert.match(catalogSource, /profileCheckedAt \|\| parsed\.savedAt/);
  assert.match(catalogSource, /profileAge > CATALOG_CACHE_REVALIDATE_AFTER/);
  assert.match(catalogSource, /profileCheckedAt: Number\.isFinite\(checkedAt\)/,
    'product cache writes must preserve an independent entitlement-check timestamp');
  assert.match(catalogSource, /async function fetchCatalogProfile\(client, storeId\)[\s\S]*?from\('public_catalog_profiles'\)[\s\S]*?subscription_expires[\s\S]*?\.maybeSingle\(\)/,
    'expired snapshots must revalidate current public profile and entitlement fields');
  const initStart = catalogSource.indexOf('async function initCatalog()');
  const gateAt = catalogSource.indexOf('// ── SECURITY GATE', initStart);
  const staleCheckAt = catalogSource.indexOf('if (_cachedCatalog.isStale && navigator.onLine !== false)', initStart);
  assert.ok(staleCheckAt > initStart && staleCheckAt < gateAt,
    'stale cached profiles must be refreshed before the storefront entitlement gate');
  assert.match(catalogSource, /else if \(navigator\.onLine !== false\)[\s\S]*?_cachedCatalog = null[\s\S]*?_rpcDone = false/,
    'online profile-validation failure must use the authoritative bootstrap fallback');
  assert.match(catalogSource, /if \(!_cachedCatalog\) \{\s*writeCatalogCache/,
    'a cache hit must not refresh its age before freshness validation succeeds');
  const freshnessStart = catalogSource.indexOf('async function refreshCatalogIncrementally');
  const freshnessEnd = catalogSource.indexOf('/* ── PRODUCT DETAIL OVERLAY', freshnessStart);
  const freshness = catalogSource.slice(freshnessStart, freshnessEnd);
  assert.ok(freshness.indexOf('if (metaResult.error') < freshness.indexOf('writeCatalogCache('),
    'cache validation time may advance only after the metadata request succeeds');
});

test('vendor sync coalesces rapid IndexedDB queue triggers and throttles automatic cloud pulls', () => {
  const idbSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const appSourceLocal = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  assert.match(idbSource, /SYNC_SCHEDULE_DELAY_MS = 750/);
  assert.match(idbSource, /function schedulePendingSync\(\)/);
  assert.match(idbSource, /if \(syncScheduleTimer\) clearTimeout\(syncScheduleTimer\)/);
  assert.match(idbSource, /if \(navigator\.onLine\) schedulePendingSync\(\)/);
  assert.match(idbSource, /window\.addEventListener\('online',[\s\S]*?schedulePendingSync\(\)/);
  assert.match(idbSource, /document\.addEventListener\('visibilitychange',[\s\S]*?schedulePendingSync\(\)/);
  assert.doesNotMatch(idbSource, /setTimeout\(function \(\) \{ syncPendingToSupabase\(\); \}, 0\)/);
  assert.match(appSourceLocal, /AUTO_SYNC_COOLDOWN_MS = 15000/);
  assert.match(appSourceLocal, /if \(!forceSync && Date\.now\(\) - _lastSyncAt < AUTO_SYNC_COOLDOWN_MS\)/);
  assert.match(appSourceLocal, /syncCloudData\(currentUser, \{ force: true \}\)/);
  assert.match(appSourceLocal, /syncCloudData\(user, \{ force: true \}\)/);
});


test('marketplace product-card images use native lazy loading without changing the existing fallback path', () => {
  assert.match(marketHtml, /img\.loading = ['"]lazy['"]/,
    'marketplace product-card images must defer offscreen image loading');
  assert.match(marketHtml, /img\.decoding = ['"]async['"]/,
    'marketplace product-card images must opt into asynchronous decoding');
  const cardStart = marketHtml.indexOf('function renderProductCard(item) {');
  const cardEnd = marketHtml.indexOf('  // ── Render vendor card', cardStart);
  assert.ok(cardStart >= 0 && cardEnd > cardStart, 'marketplace product-card renderer must remain identifiable');
  const cardSource = marketHtml.slice(cardStart, cardEnd);
  assert.match(cardSource, /img\.onerror = function \(\) \{/,
    'marketplace image fallback handler must remain present');
  assert.match(cardSource, /img\.src = imgUrl;/,
    'marketplace image fallback must still retry the original public Storage URL');
});


test('Supabase Storage product images remain cache-first for offline reuse', () => {
  const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const imageStart = swSource.indexOf('/* 5. Product images — cache-first');
  const imageEnd = swSource.indexOf('/* 6. App shell', imageStart);
  const imageBlock = swSource.slice(imageStart, imageEnd);
  assert.ok(imageStart >= 0 && imageEnd > imageStart, 'service-worker image handler must remain identifiable');
  assert.match(swSource, /var IMAGE_CACHE\s*=\s*'qs-images-v4\.0'/);
  assert.match(swSource, /var isSupabaseStorage = isSupabase && url\.includes\('\/storage\/v1\/object\/'\)/,
    'Supabase Storage images must bypass the generic network-only API rule');
  assert.match(imageBlock, /cache\.match\(request\)/);
  assert.match(imageBlock, /fetch\(request\)/);
  assert.match(imageBlock, /cache\.put\(request, response\.clone\(\)\)/);
  assert.match(imageBlock, /statusText: 'Offline'/,
    'an image not previously fetched should fail offline without changing the stored image URL');
});

test('storefront product cards defer offscreen images while keeping the first visible row responsive', () => {
  const buildStart = catalogSource.indexOf('function buildCard(p, index) {');
  const buildEnd = catalogSource.indexOf('/* ── 11. RENDER PRODUCT GRID', buildStart);
  const build = catalogSource.slice(buildStart, buildEnd);
  assert.ok(buildStart >= 0 && buildEnd > buildStart, 'storefront product-card renderer must remain identifiable');
  assert.match(build, /var eagerPrimaryImage = typeof index === 'number' && index < 4;/,
    'only the first four product cards may eagerly load a primary image');
  assert.match(build, /img\.loading = i === 0 && eagerPrimaryImage \? 'eager' : 'lazy';/,
    'secondary images and offscreen dual-image primaries must remain lazy');
  assert.match(build, /imgEl\.loading = eagerPrimaryImage \? 'eager' : 'lazy';/,
    'single-image products must use the same first-four loading policy');
  assert.ok(build.indexOf("img.loading = i === 0 && eagerPrimaryImage ? 'eager' : 'lazy';") <
    build.indexOf('img.src     = safeImgSrc(src);'),
    'the native lazy/eager policy must be set before assigning dual-image sources');
  assert.ok(build.indexOf("imgEl.loading = eagerPrimaryImage ? 'eager' : 'lazy';") <
    build.indexOf('imgEl.src     = images[0];'),
    'the native lazy/eager policy must be set before assigning single-image sources');
  const gridStart = catalogSource.indexOf('function renderGrid() {');
  const gridEnd = catalogSource.indexOf('/* ── 12. CART UI', gridStart);
  const grid = catalogSource.slice(gridStart, gridEnd);
  assert.match(grid, /filtered\.forEach\(function \(p, index\) \{\s*grid\.appendChild\(buildCard\(p, index\)\);\s*\}\);/,
    'the grid must pass the visible product position into the card renderer');
});

test('marketplace refresh reuses a persisted first-page snapshot and probes freshness before full payload', () => {
  assert.match(marketHtml, /MARKET_CACHE_PREFIX = 'qs_market_snapshot_v1:'/);
  assert.match(marketHtml, /function readMarketSnapshot()/);
  assert.match(marketHtml, /function fetchMarketFreshness()/);
  assert.ok(marketHtml.includes(".select('offer_updated_at', { count: 'exact' })"));
  const recentStart = marketHtml.indexOf('async function loadRecent(append) {');
  const recentEnd = marketHtml.indexOf('// ── LOAD MORE', recentStart);
  const recent = marketHtml.slice(recentStart, recentEnd);
  assert.ok(recent.indexOf('readMarketSnapshot()') >= 0);
  assert.ok(recent.indexOf('reconcileMarketSnapshot(_snapshot)') >= 0);
  assert.ok(recent.indexOf('var res = await sb') > recent.indexOf('readMarketSnapshot()'),
    'a valid persisted snapshot must be considered before the full marketplace page query');
  assert.ok(marketHtml.includes(".select('id, display_name, slug, category, image_url, vendor_count, min_price, storefront_names, created_at')"));
});

test('marketplace cached snapshot keeps its stored order when freshness is unchanged', () => {
  const recentStart = marketHtml.indexOf('async function loadRecent(append) {');
  const recentEnd = marketHtml.indexOf('// ── LOAD MORE', recentStart);
  const recent = marketHtml.slice(recentStart, recentEnd);
  assert.match(recent, /var _cachedItems = _snapshot\.items\.slice\(\);/,
    'cached first-page items must retain the exact persisted order');
  assert.doesNotMatch(recent, /_memo\.set\('home', _cachedItems\)/,
    'an interrupted freshness probe must not mark the snapshot as fully reconciled');
  const memoReconcileStart = recent.indexOf('reconcileMarketSnapshot(_snapshot).then(function (result) {');
  const memoReconcileEnd = recent.indexOf('}).catch', memoReconcileStart);
  const memoReconcile = recent.slice(memoReconcileStart, memoReconcileEnd);
  assert.ok(memoReconcile.includes("_memo.set('home', result.items || _cachedItems)"),
    'the in-session memo must be seeded after the current route receives reconciliation');
  assert.doesNotMatch(recent, /weightedShuffle\(_snapshot\.items\.slice\(\)\)/,
    'refresh must not randomly reshuffle an unchanged persisted snapshot');
  const reconcileStart = recent.indexOf('reconcileMarketSnapshot(_snapshot).then(function (result) {');
  const reconcileEnd = recent.indexOf('}).catch', reconcileStart);
  const reconcile = recent.slice(reconcileStart, reconcileEnd);
  assert.ok(reconcile.indexOf("_memo.set('home', result.items || _cachedItems);") <
    reconcile.indexOf('if (!result.changed) return;'),
    'a successful no-change freshness result must preserve the cached order in memory');
});

test('marketplace incremental reconciliation fetches changed canonical products and protects deletions', () => {
  assert.ok(marketHtml.includes(".select('canonical_id, offer_updated_at')"));
  assert.ok(marketHtml.includes(".gte('offer_updated_at', previousFreshness.latestOfferUpdatedAt)"));
  assert.ok(marketHtml.includes(".from('qs_market_products_v2')"));
  assert.match(marketHtml, /\.in\('id', changedIds\.slice\(offset, offset \+ 100\)\)/);
  assert.match(marketHtml, /if \(Number\(now\.offerCount\) !== Number\(previousFreshness\.offerCount\)\) \{\s*return fetchAuthoritativeMarketPage\(now\)/);
  assert.ok(marketHtml.includes('merged.slice(0, _RECENT_PAGE)'));
});

test('vendor history preserves the landing/auth screen state while adding app view state', () => {
  assert.ok(appSource.includes('function mergeVendorHistoryState(view)'));
  assert.ok(appSource.includes('Object.assign({}, current)'));
  assert.match(appSource, /next.qsView = view/);
  assert.match(appSource, /next.qsVendorApp = true/);
  assert.ok(!appSource.includes('history.replaceState({ qsView: restoredView }'));
  assert.ok(!appSource.includes('history.pushState({ qsView: view }'));
  assert.ok(!appSource.includes('history.pushState({ qsView: _prevViewName'));
});

test('explicit sign-out destination survives SIGNED_OUT and is consumed only on the next initial load', () => {
  const start = appSource.indexOf('async function requestSignOut()');
  const end = appSource.indexOf('function handleAuthLogout(options = {})', start);
  const signOutFlow = appSource.slice(start, end);
  const markerAt = signOutFlow.indexOf("sessionStorage.setItem('qs_show_auth_after_signout', 'true')");
  const signOutAt = signOutFlow.indexOf("supabase.auth.signOut({ scope: 'local' })");
  assert.ok(markerAt >= 0, 'explicit sign-out destination marker must exist');
  assert.ok(signOutAt >= 0, 'local Supabase sign-out must remain explicit');
  assert.ok(markerAt < signOutAt,
    'marker must be written before signOut because local signOut fires SIGNED_OUT before server revocation completes');
  assert.ok(signOutFlow.includes("next.qsScreen = 'auth'"));
  assert.ok(signOutFlow.includes('window.location.replace(window.location.pathname)'));

  const logoutStart = appSource.indexOf('function handleAuthLogout(options = {})');
  const logoutEnd = appSource.indexOf('function initOnlineOfflineHandlers', logoutStart);
  const logoutFlow = appSource.slice(logoutStart, logoutEnd);
  assert.match(logoutFlow, /if \(options\.initialLoad\) sessionStorage\.removeItem\('qs_show_auth_after_signout'\)/,
    'SIGNED_OUT must not consume the marker before the reload');
  assert.match(appSource, /document\.addEventListener\('click', async function \(event\) \{[\s\S]*?await requestSignOut\(\)/,
    'the Settings button must use the same guarded sign-out flow');
});

test('authenticated vendor Back history is handled by appss and confirms sign-out at the boundary', () => {
  assert.match(qsInitSource, /if \(document\.body\.classList\.contains\('mode-app'\)\) return;/,
    'landing/auth popstate handling must not intercept authenticated vendor history');
  assert.match(appSource, /function setActiveView\(view, resetScroll = false, fromHistory = false\)/);
  assert.match(appSource, /if \(prevIdx !== -1 && !fromHistory\)/,
    'restoring a popped vendor view must not push a duplicate entry');
  assert.match(appSource, /if \(targetView && _TAB_ORDER\.includes\(targetView\)\)\s*\{\s*setActiveView\(targetView, false, true\)/,
    'Back must restore Home as well as other vendor tabs');
  assert.match(appSource, /if \(currentUser && document\.body\.classList\.contains\('mode-app'\)\)\s*\{[\s\S]*?requestSignOut\(\)/,
    'Back at the authenticated app boundary must ask before signing out');
});

test('marketplace product handoff opens once and does not replay after storefront refresh', () => {
  assert.match(catalogSource, /var MARKET_HANDOFF_PID = \(_p\.get\('pid'\) \|\| ''\)/);
  assert.match(catalogSource, /if \(MARKET_ORIGIN && MARKET_HANDOFF_PID\)[\s\S]*?searchParams\.delete\('pid'\)/,
    'marketplace pid must be removed from the address after its one-time handoff is captured');
  assert.match(catalogSource, /var _pidParam = MARKET_HANDOFF_PID/);
  assert.match(catalogSource, /var MARKET_RETURN_URL = MARKET_ORIGIN[\s\S]*?MARKET_PRODUCT/,
    'the originating marketplace product slug must remain available for the return path');
});

test('failed image replacement preserves the existing product image and reports decode errors clearly', () => {
  const imageHandlerStart = inventorySource.indexOf('function initImageUploadHandler()');
  const imageHandlerEnd = inventorySource.indexOf('// ADD / EDIT FORM', imageHandlerStart);
  const imageHandler = inventorySource.slice(imageHandlerStart, imageHandlerEnd);
  assert.match(imageHandler, /failed replacement must not erase the image already attached/);
  assert.doesNotMatch(imageHandler, /else \{ if \(slot === 'img1'\) clearInvImage\(\)/);
  assert.match(imageHandler, /img2Input\.value = ''/,
    'the second image input must allow selecting the same file again');
  assert.match(appSource, /The selected image could not be opened/);
  assert.match(appSource, /The selected image could not be read from this device/);
  assert.match(appSource, /Prefer the low-copy Blob URL path/);
  assert.match(appSource, /img\.onerror = loadViaDataUrl/,
    'a failed Blob URL decode must fall back to an independent FileReader data URL read');
  assert.doesNotMatch(appSource, /file\.type && !\/\^image/,
    'valid Android image bytes must not be rejected only because the provider reports a generic MIME type');
  assert.doesNotMatch(appSource, /file\.type && !\/\^image/);
  assert.match(inventorySource, /The image could not be prepared or uploaded/);
});

test('offline queue ownership uses only the authenticated app identity, never stale cached user hints', () => {
  const idbSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const ownerStart = idbSource.indexOf('function getQueueOwnerId() {');
  const ownerEnd = idbSource.indexOf('// Old queue rows have no owner.', ownerStart);
  assert.ok(ownerStart >= 0 && ownerEnd > ownerStart, 'queue owner resolver should remain a small isolated function');
  const ownerResolver = idbSource.slice(ownerStart, ownerEnd);
  assert.match(ownerResolver, /window\.__QS_APP/);
  assert.match(ownerResolver, /app\.getUser\(\)/);
  assert.match(ownerResolver, /return user && user\.id \? String\(user\.id\) : null/);
  assert.doesNotMatch(ownerResolver, /localStorage|qs_last_user_id|qs_user_cache/, 'cached identity hints must never assign ownership to a new offline write');
});

test('PWA worker validates the full app shell before activating an update', () => {
  const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const initSource = fs.readFileSync(path.join(root, 'qs-init.js'), 'utf8');
  const cssSource = fs.readFileSync(path.join(root, 'styless.css'), 'utf8');

  assert.match(swSource, /UPDATE_DYNAMIC_ASSETS/);
  assert.match(swSource, /discoverDocumentAssets/);
  assert.match(swSource, /cache: 'reload'/);
  assert.match(swSource, /credentials: 'same-origin'/);
  assert.match(swSource, /await self\.skipWaiting\(\)/,
    'the worker may activate only after all required assets have been fetched and cached');
  assert.match(swSource, /var CACHE_NAME\s*=\s*'qs-v2\.1\.17'/,
    'use a new app-shell cache identity for each release so old and new static JS cannot be mixed');
  assert.match(swSource, /var IMAGE_CACHE\s*=\s*'qs-images-v4\.0'/);
  assert.match(swSource, /var MARKET_CACHE\s*=\s*'qs-market-v2\.1'/);
  assert.match(swSource, /if \(!assetResponse \|\| !assetResponse\.ok \|\| assetResponse\.type === 'opaque'\)/);
  assert.match(swSource, /var refreshedAssets = \[\]/);
  assert.match(swSource, /previousEntries/);
  assert.match(swSource, /attemptedWrites/);
  assert.match(swSource, /cache\.delete\(cacheWrites\[rollbackIndex\]\.request\)/,
    'a failed cache write must attempt to restore or remove every key touched');
  assert.ok(swSource.indexOf('for (var assetUrl of assetUrls)') < swSource.indexOf('var cache = await caches.open(CACHE_NAME)'),
    'do not mutate the old app-shell cache until every network asset has passed validation');

  assert.match(initSource, /navigator\.serviceWorker\.register\('sw\.js', \{ updateViaCache: 'none' \}\)/,
    'service-worker script checks must bypass the browser HTTP cache');
  assert.match(initSource, /navigator\.serviceWorker\.addEventListener\('controllerchange'/);
  assert.match(initSource, /showUpdateBanner\(\)/);
  assert.doesNotMatch(initSource, /QS_REFRESH_APP_SHELL|new MessageChannel\(\)/,
    'first rollout must not depend on a page-to-worker message understood only by new clients');
  assert.match(initSource, /window\.location\.reload\(\)/);
  assert.match(initSource, /hasOpenVendorEditor\(\)/);
  assert.match(cssSource, /\.qs-update-ready/);
  const controllerHandlerStart = initSource.indexOf("navigator.serviceWorker.addEventListener('controllerchange'");
  const controllerHandlerEnd = initSource.indexOf("window.addEventListener('load'", controllerHandlerStart);
  const controllerHandler = initSource.slice(controllerHandlerStart, controllerHandlerEnd);
  assert.doesNotMatch(controllerHandler, /location\.reload/,
    'a worker takeover must never force-reload an active vendor page');
});

test('PWA install failure leaves the old app-shell cache untouched and does not activate', async () => {
  const vm = require('node:vm');
  const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const origin = 'https://quickshop.test';
  const handlers = {};
  const puts = [];
  const requests = [];
  let skipWaitingCalled = false;
  let cacheOpened = false;
  let cacheEntries = null;

  async function runInstall(failUrl, failPutAt) {
    handlers.install = null;
    puts.length = 0;
    requests.length = 0;
    skipWaitingCalled = false;
    cacheOpened = false;
    let writeCount = 0;
    let failureInjected = false;
    const entries = new Map();
    entries.set(origin + '/styless.css', new Response('old-css', { status: 200 }));
    const cache = {
      put: async (request, response) => {
        writeCount += 1;
        if (!failureInjected && failPutAt === writeCount) {
          failureInjected = true;
          throw new Error('simulated cache write failure');
        }
        puts.push(request.url);
        entries.set(request.url, response.clone());
      },
      match: async (request) => {
        const response = entries.get(request.url);
        return response ? response.clone() : undefined;
      },
      delete: async (request) => entries.delete(request.url)
    };
    const self = {
      location: { origin },
      addEventListener: (type, handler) => { handlers[type] = handler; },
      importScripts: (scriptPath) => {
        assert.equal(scriptPath, 'boot-recovery.js');
        self.QSBootRecovery = require('../boot-recovery.js');
      },
      skipWaiting: async () => { skipWaitingCalled = true; },
      clients: { claim: async () => {} }
    };
    const caches = {
      open: async (name) => { cacheOpened = true; assert.equal(name, 'qs-v2.1.17'); return cache; },
      keys: async () => ['qs-v2.1.15', 'qs-images-v4.0', 'qs-market-v2.1'],
      delete: async () => true
    };
    const fakeFetch = async (request) => {
      const url = typeof request === 'string' ? request : request.url;
      requests.push(url);
      if (url === failUrl) return new Response('unavailable', { status: 503 });
      if (url === origin + '/') {
        return new Response('<link rel="stylesheet" href="/styless.css"><script src="/boot-recovery.js"></script><script src="/public-store-route.js"></script><script src="/qs-init.js"></script>', { status: 200 });
      }
      if (url === origin + '/search.html') {
        return new Response('<script src="/search.js"></script>', { status: 200 });
      }
      return new Response('asset', { status: 200 });
    };
    vm.runInNewContext(swSource, {
      self, caches, fetch: fakeFetch, URL, Request, Response, Promise, Set, console
    });
    let waitForInstall;
    cacheEntries = entries;
    handlers.install({ waitUntil: (promise) => { waitForInstall = promise; } });
    await waitForInstall;
    return entries;
  }

  const failedAsset = origin + '/appss.js';
  await assert.rejects(runInstall(failedAsset), /Required app asset could not be refreshed/);
  assert.equal(cacheOpened, false, 'failed preflight must not even open the existing shell cache');
  assert.equal(puts.length, 0, 'no cached asset may be replaced after a failed network preflight');
  assert.equal(skipWaitingCalled, false, 'failed install must leave the old worker active');

  await assert.rejects(runInstall(null, 2), /simulated cache write failure/);
  assert.equal(skipWaitingCalled, false, 'a cache write failure must also prevent activation');
  assert.equal(await cacheEntries.get(origin + '/styless.css').text(), 'old-css',
    'a failed cache write must restore the previously cached stylesheet');
  assert.equal(cacheEntries.has(origin + '/qs-init.js'), false,
    'a failed write for a previously uncached asset must remove the partial new entry');

  await runInstall(null);
  assert.equal(skipWaitingCalled, true, 'successful full preflight may activate the new worker');
  assert.ok(cacheOpened);
  assert.ok(puts.includes(origin + '/'));
  assert.ok(puts.includes(origin + '/index.html'));
  assert.ok(puts.includes(origin + '/search.html'));
  for (const asset of ['boot-recovery.js', 'public-store-route.js', 'qs-init.js', 'styless.css', 'search.js', 'catalog.js', 'indexeddb_sync.js', 'share-catalog.js', 'appss.js', 'canonical.js', 'inventory.js']) {
    assert.ok(puts.includes(origin + '/' + asset), 'refreshed app shell must include ' + asset);
  }
  assert.ok(requests.indexOf(origin + '/appss.js') >= 0);
});

test('offline sync actions are vendor-scoped and concurrent callers share the real result', () => {
  const idbSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(idbSource, /storedAction\.userId = ownerId/);
  const addPendingStart = idbSource.indexOf('addPendingChange: async function (action) {');
  const addPendingEnd = idbSource.indexOf('getAllPending: async function (userId)', addPendingStart);
  const addPending = idbSource.slice(addPendingStart, addPendingEnd);
  assert.ok(addPending.indexOf('resolve(addedId)') > addPending.indexOf('tx.oncomplete'),
    'a queued mutation must not resolve before its IndexedDB transaction commits');

  assert.match(idbSource, /getAllPending: async function \(userId\)/);
  assert.match(idbSource, /action\.userId === userId/);
  assert.match(idbSource, /function legacyActionMatchesCurrentState/);
  assert.match(idbSource, /claimPendingForUser: async function \(id, userId\)/);
  assert.match(idbSource, /async function claimLegacyDeleteActions\(legacyActions, supabase, userId\)/);
  assert.match(idbSource, /\.eq\('user_id', userId\)\.in\('id', ids\)/,
    'legacy delete actions may be claimed only after a user-scoped ownership query');
  assert.doesNotMatch(idbSource, /failedBatches\.push\('unassigned-pending'\)/,
    'unowned legacy rows must never fail current-account sync');
  assert.match(idbSource, /warning: 'unassigned-pending'/,
    'unowned legacy rows must remain quarantined without turning an otherwise successful sync into a failure');
  assert.match(idbSource, /var syncInFlightPromise = null/);
  assert.match(idbSource, /return syncInFlightPromise/);
  assert.match(idbSource, /syncAgainRequested = true/);
  assert.match(idbSource, /while \(syncAgainRequested && navigator\.onLine\)/,
    'edits added during an active push must be picked up by a follow-up pass');
  assert.match(idbSource, /ok: false, skipped: true, reason: 'offline'/,
    'offline must never be reported as a successful upload');
  assert.doesNotMatch(idbSource, /return \{ ok: true, skipped: true, reason: 'already-syncing' \}/,
    'an in-flight sync must never be reported as a successful upload');

  assert.match(appSource, /async function syncCloudData\(user, options = \{\}\)[\s\S]*?if \(syncCloudInFlightPromise\)[\s\S]*?return syncCloudInFlightPromise/);
  assert.match(appSource, /ok: false, pullOk: false, skipped: true, reason,[\s\S]*?Offline — changes remain queued/);
  assert.doesNotMatch(appSource, /return \{ ok: true, skipped: true, reason: !navigator\.onLine/);

  assert.match(appSource, /getAllPending\(user\.id\)/);
  assert.match(appSource, /const initialSyncResult = await syncCloudData\(user, \{ force: true \}\)/);
  assert.match(appSource, /initialSyncResult\.cloudProductCount === 0/,
    'login recovery may bulk-queue local products only after a successful pull confirms an empty cloud catalog');
  assert.match(appSource, /cloudProductCount: cloudProductCount/);
  const cloudSyncStart = appSource.indexOf('async function syncCloudDataInternal');
  const cloudSyncEnd = appSource.indexOf('§5  AUTH', cloudSyncStart);
  const cloudSync = appSource.slice(cloudSyncStart, cloudSyncEnd);
  assert.match(cloudSync, /const queuedAfterPull = await window\.qsdb\.getAllPending\(user\.id\)/);
  assert.match(cloudSync, /if \(queuedAfterPull && queuedAfterPull\.length > 0\)/);
  assert.match(cloudSync, /pendingResult = await window\.qsdb\.syncPendingToSupabase\(\)/,
    'edits queued during the cloud pull must be flushed before sync completion is reported');
  const syncNowStart = appSource.indexOf('const btnSyncNow');
  const syncNowEnd = appSource.indexOf('const btnLoadDemo', syncNowStart);
  const syncNow = appSource.slice(syncNowStart, syncNowEnd);
  assert.match(syncNow, /syncCloudData\(currentUser, \{ force: true, suppressToast: true \}\)/);
  assert.doesNotMatch(syncNow, /syncPendingToSupabase\(\)/,
    'manual Sync Now must not push the same queue twice');
  assert.doesNotMatch(syncNow, /for \(const p of state\.products\)/,
    'manual Sync Now must not re-enqueue the entire catalog when no product changed');
});

test('sync outcome toast waits until the post-pull pending queue recheck is complete', () => {
  const cloudSyncStart = appSource.indexOf('async function syncCloudDataInternal');
  const cloudSyncEnd = appSource.indexOf('§5  AUTH', cloudSyncStart);
  const cloudSync = appSource.slice(cloudSyncStart, cloudSyncEnd);
  const postPullCheck = cloudSync.indexOf('const queuedAfterPull = await window.qsdb.getAllPending(user.id)');
  const retryOutcome = cloudSync.indexOf("if (pendingResult && pendingResult.retryable)");
  const genericOutcome = cloudSync.indexOf("Some changes could not be synced yet");
  assert.ok(postPullCheck >= 0 && retryOutcome > postPullCheck,
    'retry-later messaging must use the result after the final post-pull push');
  assert.ok(genericOutcome > postPullCheck,
    'deterministic failure messaging must also wait for the final queue outcome');
  assert.match(cloudSync, /if \(options\.suppressToast !== true\)/,
    'callers that render their own final outcome must be able to suppress the internal toast');
  const syncNowStart = appSource.indexOf('const btnSyncNow');
  const syncNowEnd = appSource.indexOf('const btnLoadDemo', syncNowStart);
  const syncNow = appSource.slice(syncNowStart, syncNowEnd);
  assert.match(syncNow, /syncCloudData\(currentUser, \{ force: true, suppressToast: true \}\)/,
    'Sync Now must show only its own final result, not a duplicate internal toast');
});


test('confirmed product upserts atomically patch only the matching vendor storefront snapshots', () => {
  const idbSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(idbSource, /function patchCatalogSnapshotsForVendor\(userId, rows\)/);
  assert.match(idbSource, /String\(snapshot\.storeId \|\| ''\) !== String\(userId\)/);
  assert.match(idbSource, /snapshot\.products = products/);
  assert.match(idbSource, /snapshot\.meta = meta/);
  assert.match(idbSource, /localStorage\.setItem\(key, JSON\.stringify\(snapshot\)\)/);
  const upsertStart = idbSource.indexOf("var r1 = await supabase.rpc('qs_upsert_products_and_listings_v3'");
  const upsertEnd = idbSource.indexOf('// ── Product deletes', upsertStart);
  const upsert = idbSource.slice(upsertStart, upsertEnd);
  assert.ok(upsert.indexOf("var r1 = await supabase.rpc('qs_upsert_products_and_listings_v3'") < upsert.indexOf('patchCatalogSnapshotsForVendor(userId, confirmedProductRows)'));
  assert.match(upsert, /else\s*\{[\s\S]*?patchCatalogSnapshotsForVendor\(userId, confirmedProductRows\)/);
  assert.match(upsert, /collectConfirmedProductApplications\(\s*productUpsertRows, productUpsertActIds, rpcRows, productSupersededActIdsById\s*\)/);
  assert.match(upsert, /doneActIds = doneActIds\.concat\(confirmedProductApplications\.doneActionIds\)/);
  assert.match(upsert, /if \(isTransientSyncError\(isolatedResult\.error\)\) break/);
  assert.match(idbSource, /Number\(row\.qty \|\| 0\) > 0/);
});

test('storefront page entry always checks compact freshness metadata without a full catalogue refetch', () => {
  assert.doesNotMatch(catalogSource, /CATALOG_FRESHNESS_TTL/);
  const initStart = catalogSource.indexOf('async function initCatalog()');
  const initEnd = catalogSource.indexOf('/* ── 18.', initStart);
  const init = catalogSource.slice(initStart, initEnd);
  assert.match(init, /refreshCatalogIncrementallyWithRetry\(client, storeId, _catalogCacheInput,/);
  assert.match(catalogSource, /\.select\('id, updated_at, qty'\)/);
  assert.match(catalogSource, /fetchCatalogProductsByIds\(client, storeId, changedIds\)/);
  assert.match(catalogSource, /from\('public_catalog_products'\)/,
    'freshness requests must use the active-stock public view');
  assert.doesNotMatch(catalogSource, /from\('products'\)/,
    'anonymous storefront requests must not target the protected base table');
});

test('closed storefront detail overlay cannot bleed through the product grid during scroll', () => {
  assert.match(catalogSource, /#cat-detail\{[\s\S]*?visibility:hidden;pointer-events:none/);
  assert.match(catalogSource, /#cat-detail\.open\{[\s\S]*?visibility:visible;pointer-events:auto/);
  assert.match(catalogSource, /#cat-detail-name\{font-size:24px;font-weight:900;color:#fff/);
});

test('auth Home control is prominent and navigates without depending on browser Back history', () => {
  const homeStart = qsInitSource.indexOf("target.closest('#btnBackToLanding')");
  const homeEnd = qsInitSource.indexOf('// Scroll-reveal', homeStart);
  const handler = qsInitSource.slice(homeStart, homeEnd);
  assert.match(handler, /window\.__qs_showLanding\(\)/);
  assert.doesNotMatch(handler, /window\.history\.back\(\)/);
  assert.match(styleSource, /#btnBackToLanding\s*\{[\s\S]*?min-height: 44px/);
  assert.match(styleSource, /#btnBackToLanding\s*\{[\s\S]*?linear-gradient/);
});

test('Android image preparation keeps the Blob URL fast path and a real FileReader fallback', () => {
  const start = appSource.indexOf('function compressImage(file, maxWidth = 1024, quality = 0.7)');
  const end = appSource.indexOf('const getSupabase', start);
  const source = appSource.slice(start, end);
  assert.match(source, /URL\.createObjectURL\(file\)/);
  assert.match(source, /URL\.revokeObjectURL\(objectUrl\)/);
  assert.match(source, /createImageBitmap\(file\)/,
    'mobile image preparation should try the direct Blob decoder first');
  assert.match(source, /img\.onerror = loadViaDataUrl/,
    'Blob URL decode failure must trigger a second independent FileReader path');
  assert.match(source, /reader\.readAsDataURL\(decodeBlob\)/);
});


test('marketplace removes stale cards through an authoritative first-page fallback when active offers disappear', () => {
  const start = marketHtml.indexOf('async function reconcileMarketChangedProducts');
  const end = marketHtml.indexOf('async function reconcileMarketSnapshotInternal', start);
  const reconcile = marketHtml.slice(start, end);
  assert.match(reconcile, /Number\(now\.offerCount\) !== Number\(previousFreshness\.offerCount\)[\s\S]*?return fetchAuthoritativeMarketPage\(now\)/);
  assert.match(marketHtml, /async function fetchAuthoritativeMarketPage\(freshness\)[\s\S]*?from\('qs_market_products_v2'\)[\s\S]*?\.range\(0, _RECENT_PAGE - 1\)/);
  assert.match(marketHtml, /writeMarketSnapshot\(items, currentFreshness, Date\.now\(\)\)/);
});

test('marketplace freshness probe cooldown is persisted and overlapping reconciliations are coalesced', () => {
  assert.match(marketHtml, /probedAt: Number\(probedAt \|\| now\)/);
  assert.match(marketHtml, /var _marketReconcilePromise = null/);
  assert.match(marketHtml, /_marketReconcilePromise = reconcileMarketSnapshotInternal\(snapshot\)[\s\S]*?finally\(function \(\) \{ _marketReconcilePromise = null; \}\)/);
  assert.match(marketHtml, /_lastLifecycleRefresh = Date\.now\(\)/);
  assert.match(marketHtml, /_marketInitialPageShowHandled/);
});

test('marketplace offer details are fetched only after a product card is opened, not on scroll touchstart', () => {
  assert.doesNotMatch(marketHtml, /addEventListener\('touchstart', function \(\) \{ _prefetchProduct\(item\);/);
  assert.match(marketHtml, /card\.addEventListener\('click', open\)/);
  assert.match(marketHtml, /\.select\('product_id, vendor_id, storefront_name, storefront_tagline, storefront_avatar_url, price'\)/);
  assert.match(marketHtml, /_prefetchProduct\(item\);\s*\/\/ only after an actual product-card open/);
});

test('offline image queue persists binary image data outside the product JSON queue', () => {
  const source = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(source, /DB_VERSION = 2/);
  assert.match(source, /IMAGE_STORE_NAME = 'pending_images'/);
  assert.match(source, /putPendingImage/);
  assert.match(source, /getPendingImage/);
  assert.match(source, /clearPendingImage/);
  assert.match(source, /objectStore\(IMAGE_STORE_NAME\)\.put\(record\)/);
  assert.match(source, /localImageRefs/);
  assert.match(source, /qsdb\.markPendingConflict/);
  assert.match(source, /!action\.conflict/);
});

test('product updates carry a server version and use the concurrency-safe RPC', () => {
  const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  const migrationSource = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000100_product_concurrency_and_offline_image_upload.sql'),
    'utf8'
  );

  assert.match(inventorySource, /serverUpdatedAt/);
  assert.match(inventorySource, /expectedUpdatedAt/);
  assert.match(inventorySource, /syncConflict/);
  assert.match(syncSource, /qs_upsert_products_and_listings_v3/);
  assert.match(syncSource, /product-conflicts/);
  assert.match(syncSource, /markPendingConflict/);
  assert.match(syncSource, /server_updated_at/);
  assert.match(appSource, /serverUpdatedAt/);
  assert.match(appSource, /syncConflict/);
  assert.match(migrationSource, /qs_upsert_products_and_listings_v3/);
  assert.match(migrationSource, /expected_updated_at/);
  assert.match(migrationSource, /status := 'conflict'/);
  assert.match(migrationSource, /date_trunc\('milliseconds'/);
});

test('stock and sale mutations are semantic atomic intents, never client-computed absolute quantities', () => {
  const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const migrationSource = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000100_product_concurrency_and_offline_image_upload.sql'),
    'utf8'
  );

  assert.match(appSource, /type: 'addStock'/);
  assert.match(appSource, /requestId: noteUid\(\)/);
  assert.doesNotMatch(appSource, /app\(\)\.newRequestId/, 'appss.js must not call inventory.js private bridge helpers');
  assert.doesNotMatch(appSource, /doAddStock[\\s\\S]{0,1200}type: 'updateProduct'/,
    'restock must not queue a whole-product absolute quantity write');
  assert.match(appSource, /type: 'addSale'/);
  assert.doesNotMatch(appSource, /addSale'[\\s\\S]{0,500}updateProduct/,
    'sale must not queue a second independent product-quantity write');
  assert.match(syncSource, /qs_apply_stock_delta_v3/);
  assert.match(syncSource, /qs_record_sale_v3/);
  assert.match(syncSource, /qs_reverse_sale_v3/);
  assert.match(migrationSource, /FOR UPDATE/i);
  assert.match(migrationSource, /product_stock_mutations_v3/);
  assert.match(migrationSource, /Insufficient stock/);
});

test('legacy queued stock intents receive one durable UUID request ID before the atomic stock RPC', () => {
  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const stockStart = syncSource.indexOf('for (var si = 0; si < stockSerial.length');
  const stockEnd = syncSource.indexOf('for (var sai = 0; sai < saleIntentSerial.length', stockStart);
  const stock = syncSource.slice(stockStart, stockEnd);
  assert.match(stock, /var requestId = await ensureActionRequestId\(act\)/);
  assert.match(stock, /qs_apply_stock_delta_v3/);
  assert.match(syncSource, /setPendingRequestId\(action\.id, requestId\)/);
});

test('product image selection uses one local-first staging path for online and offline sessions', () => {
  const source = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const start = source.indexOf('async function uploadImageToSlot(file, slot, context)');
  const end = source.indexOf('function initImageUploadHandler()', start);
  assert.ok(start >= 0 && end > start, 'product image preparation must remain isolated in one function');
  const uploadPath = source.slice(start, end);
  assert.match(uploadPath, /putPendingImage/);
  assert.doesNotMatch(uploadPath, /storage\.from\(['"]user_images['"]\)\.upload/,
    'image selection must not upload remotely before the product mutation is queued');
  assert.match(uploadPath, /Image prepared and saved on this device/);
  assert.match(uploadPath, /Image saved offline/);
});


test('stock undo intents use a validated semantic action type and survive offline queueing', () => {
  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');

  assert.match(syncSource, /'addStock', 'adjustStock'/,
    'the offline queue validator must accept both current and legacy stock-intent names');
  assert.match(syncSource, /\['addProduct','updateProduct','removeProduct','addStock','adjustStock'\]/);
  assert.match(syncSource, /case 'addStock':\s*case 'adjustStock':\s*return contains\(localState\.products, item\.productId\)/);
  assert.match(appSource, /type: 'adjustStock'/);
  assert.match(syncSource, /case 'addStock':\s*case 'adjustStock':[\s\S]*?stockSerial\.push\(act\)/,
    'stock undo actions must reach the atomic stock-delta path');
});

test('offline image blobs are retained until the product write is confirmed', () => {
  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');

  const imageUploadStart = syncSource.indexOf('Resolve offline image blobs before the product RPC');
  const productRpcStart = syncSource.indexOf("supabase.rpc('qs_upsert_products_and_listings_v3'");
  const imageSection = syncSource.slice(imageUploadStart, productRpcStart);

  assert.match(imageSection, /upsert: true/,
    'a retry after an upload succeeded but the product RPC failed must not die on Storage 409');
  assert.doesNotMatch(imageSection, /clearPendingImage\(imageRefId\)/,
    'the durable local image must remain until the product RPC is confirmed');
  assert.match(syncSource, /appliedImageRef/);
  assert.match(syncSource, /finalizePendingImageHandoff\(userId, appliedRow\.id, appliedRefId, durableImageUrl\)/,
    'confirmed product rows must atomically rebase queued references before releasing local blobs');
  assert.match(syncSource, /images\.delete\(imageRef\)/);
});

test('sale and reversal request IDs cannot be reused across unrelated stock operations', () => {
  const migrationSource = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000100_product_concurrency_and_offline_image_upload.sql'),
    'utf8'
  );
  assert.match(migrationSource, /request_id already used by another stock mutation/);
  assert.match(migrationSource, /v_stock\.product_id <> v_sale\.product_id/);
  assert.match(migrationSource, /v_stock\.delta <> v_sale\.qty/);
});


test('new-product offline image refs are queued before add and cleared only after the queue commit', () => {
  const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const handlerStart = inventorySource.indexOf('const canonicalId = selectedCanonicalId()');
  const addBranchStart = inventorySource.indexOf('} else {\n            product = {', handlerStart);
  const queueCall = inventorySource.indexOf('await queueProductMutationBeforeApply(syncType, queuedProduct', addBranchStart);
  const addSuccess = inventorySource.indexOf('Product saved on this device. Publishing after sync completes.');
  assert.ok(handlerStart >= 0 && addBranchStart > handlerStart && queueCall > addBranchStart && addSuccess > queueCall);
  const addBranch = inventorySource.slice(addBranchStart, queueCall);
  assert.match(addBranch, /_queuedLocalImageRefs = \{[\s\S]*img1:[\s\S]*img2:/);
  const preparedQueue = inventorySource.slice(addBranchStart, queueCall);
  assert.match(preparedQueue, /const _localRefsForQueue/);
  assert.match(preparedQueue, /queuedProduct\.localImageRefs = \(_localRefsForQueue\.img1 \|\| _localRefsForQueue\.img2\)/);
  const clearRefsAt = inventorySource.indexOf('_pendingLocalImageRefs.img1 = null', addSuccess);
  const clearFormAt = inventorySource.indexOf('clearAddForm()', addSuccess);
  assert.ok(clearRefsAt > addSuccess && clearFormAt > clearRefsAt,
    'image refs and form must remain intact until the durable queue write succeeds');
  assert.match(inventorySource, /localImageRefs: queuedProduct\.localImageRefs/);
  assert.match(inventorySource, /const queuedActionId = await window\.qsdb\.addPendingChange\(\{ type: syncType, item: queuedProduct \}\)/);
});

test('legacy sale and reversal queue rows receive one durable UUID request id before v3 RPCs', () => {
  const source = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(source, /setPendingRequestId: async function \(id, requestId\)/);
  const saleStart = source.indexOf('for (var sai = 0; sai < saleIntentSerial.length');
  const saleEnd = source.indexOf('for (var sri = 0; sri < saleReverseSerial.length', saleStart);
  const sale = source.slice(saleStart, saleEnd);
  assert.match(sale, /createDurableRequestId\(\)/);
  assert.match(sale, /setPendingRequestId\(saleAct\.id, saleRequestId\)/);
  assert.match(sale, /qs_record_sale_v3/);

  const reverseStart = source.indexOf('for (var sri = 0; sri < saleReverseSerial.length');
  const reverseEnd = source.indexOf('// ── Mark done', reverseStart);
  const reverse = source.slice(reverseStart, reverseEnd);
  assert.match(reverse, /createDurableRequestId\(\)/);
  assert.match(reverse, /setPendingRequestId\(reverseAct\.id, reverseRequestId\)/);
  assert.match(reverse, /qs_reverse_sale_v3/);
});

test('sale reversal migration is syntactically coherent and applies the stock delta exactly once', () => {
  const migrationSource = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000100_product_concurrency_and_offline_image_upload.sql'),
    'utf8'
  );
  const start = migrationSource.indexOf('create or replace function public.qs_reverse_sale_v3');
  const end = migrationSource.indexOf('revoke all on function public.qs_reverse_sale_v3', start);
  assert.ok(start >= 0 && end > start);
  const fn = migrationSource.slice(start, end);
  assert.equal((fn.match(/qs_apply_stock_delta_v3\(/g) || []).length, 1,
    'sale reversal must restore stock exactly once');
  assert.doesNotMatch(fn, /delete from public\.sales\s+from public\.sales/,
    'reversal must not contain the invalid duplicate-target DELETE form');
  const deleteStmt = fn.slice(fn.indexOf('delete from public.sales'), fn.indexOf(';', fn.indexOf('delete from public.sales')) + 1);
  assert.doesNotMatch(deleteStmt, /\blimit\s+1/,
    'PostgreSQL DELETE has no LIMIT clause');
  assert.match(fn, /delete from public\.sales\s+where id = p_sale_id and user_id = v_uid/);
});


test('product deletion is compare-and-delete and cannot erase a newer cross-device edit', () => {
  const inventory = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const migration = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000400_versioned_product_deletes_and_notes.sql'),
    'utf8'
  );
  assert.match(inventory, /deleteExpectedUpdatedAt[\s\S]*requestId: app\(\)\.newRequestId\(\)/);
  assert.match(sync, /qs_delete_product_v3/);
  assert.doesNotMatch(sync, /qs_delete_products_v2/);
  assert.match(sync, /markPendingConflict\(deleteAct\.id/);
  assert.match(sync, /remoteProductResult[\s\S]*restoreProduct/);
  assert.match(migration, /where p\.id = p_product_id and p\.user_id = v_uid[\s\S]*for update/i);
  assert.match(migration, /date_trunc\('milliseconds',v_existing_updated_at\) is distinct from/i);
  assert.match(migration, /delete from public\.qs_vendor_listings/);
  assert.match(migration, /grant execute on function public\.qs_delete_product_v3\(text,timestamptz,uuid\) to authenticated/);
});

test('notes use versioned RPCs; saveState cannot bypass the queue with an unconditional upsert', () => {
  const app = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const migration = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000400_versioned_product_deletes_and_notes.sql'),
    'utf8'
  );
  const saveStateStart = app.indexOf('async function saveState()');
  const saveStateEnd = app.indexOf('// ── LOCAL STATE SCHEMA VALIDATOR', saveStateStart);
  const saveState = app.slice(saveStateStart, saveStateEnd);
  assert.doesNotMatch(saveState, /from\('notes'\)\.upsert/);
  assert.match(app, /editingNoteExpectedUpdatedAt/);
  assert.match(app, /expectedUpdatedAt: expectedUpdatedAt != null/);
  assert.match(app, /pendingNoteIds/);
  assert.match(sync, /qs_sync_notes_v3/);
  assert.match(sync, /qs_delete_note_v3/);
  assert.match(sync, /noteUpsertActionIdsByNote/);
  assert.match(sync, /setPendingExpectedUpdatedAt/);
  assert.match(migration, /date_trunc\('milliseconds',v_existing_updated_at\) is distinct from/i);
  assert.match(migration, /entity_type <> 'note_upsert'/);
  assert.match(migration, /grant execute on function public\.qs_sync_notes_v3\(jsonb\) to authenticated/);
  assert.match(migration, /grant execute on function public\.qs_delete_note_v3\(uuid,timestamptz,uuid\) to authenticated/);
});

test('offline edits followed by deletes use the just-applied server version in queue order', () => {
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(sync, /rebaseQueuedProductActionsAfterApply\(/);
  assert.match(sync, /deletion\.item = Object\.assign\(\{\}, deletion\.item, \{ expectedUpdatedAt: serverMs \}\)/);
  assert.match(sync, /followupNoteDelete\.item = Object\.assign\(\{\}, followupNoteDelete\.item, \{ expectedUpdatedAt: appliedNoteMs \}\)/);
  assert.match(sync, /setPendingExpectedUpdatedAt\(deletion\.id, serverMs\)/);
  assert.match(sync, /setPendingExpectedUpdatedAt\(followupNoteDelete\.id, appliedNoteMs\)/);
});

test('iOS Safari and Android share the durable IndexedDB image queue path', () => {
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const inventory = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  assert.match(sync, /IMAGE_STORE_NAME = 'pending_images'/);
  assert.match(sync, /objectStore\(IMAGE_STORE_NAME\)\.put\(record\)/);
  assert.match(sync, /getPendingImage/);
  assert.match(sync, /clearPendingImage/);
  assert.match(inventory, /putPendingImage/);
  assert.match(inventory, /URL\.createObjectURL/);
  assert.match(inventory, /URL\.revokeObjectURL/);
  assert.match(sync, /createDurableRequestId/);
});


test('offline image references survive local-state validation, reload, and Add Product draft resume', () => {
  const app = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  const inventory = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(app, /localImageRefs: p\.localImageRefs && typeof p\.localImageRefs === 'object'/);
  assert.match(inventory, /imageRef: _pendingLocalImageRefs\.img1/);
  assert.match(inventory, /image2Ref: _pendingLocalImageRefs\.img2/);
  assert.match(inventory, /version: 2, savedAt: Date\.now\(\), fields/);
  assert.match(inventory, /\[1, 2\]\.includes\(draft\.version\)/);
  assert.match(inventory, /restorePendingProductImagePreviews/);
  assert.match(inventory, /resolvePendingImagePreview\(fields\.imageRef/);
  assert.match(inventory, /resolvePendingImagePreview\(fields\.image2Ref/);
  assert.match(sync, /getPendingImage/);
  assert.match(sync, /finalizePendingImageHandoff\(userId, appliedRow\.id, appliedRefId, durableImageUrl\)/);
  assert.match(sync, /__QS_RELEASE_PENDING_IMAGE_PREVIEW/);
});

test('large iPhone source photos are optimized before enforcing the Storage size cap', () => {
  const inventory = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const start = inventory.indexOf('async function uploadImageToSlot');
  const end = inventory.indexOf('function initImageUploadHandler', start);
  const upload = inventory.slice(start, end);
  assert.match(upload, /20 \\* 1024 \\* 1024/);
  assert.match(upload, /readImageBlobWithRetry\\(file, context\\)/);
  assert.match(upload, /const blob = await compressImage\\(imageBlob\\)/);
  assert.match(upload, /blob\\.size > 5 \\* 1024 \\* 1024/);
  assert.ok(upload.indexOf('readImageBlobWithRetry(file, context)') < upload.indexOf('compressImage(imageBlob)'));
  assert.ok(upload.indexOf('compressImage(imageBlob)') < upload.indexOf('blob.size > 5 * 1024 * 1024'));
});

test('Android image picker reads retry only transient NotReadableError and stop after selection changes', () => {
  const inventory = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const start = inventory.indexOf('async function readImageBlobWithRetry');
  const end = inventory.indexOf('async function uploadImageToSlot', start);
  assert.ok(start >= 0 && end > start, 'the image file-read retry helper must remain isolated');
  const helper = inventory.slice(start, end);
  assert.match(helper, /const delays = \\[250, 750\\]/);
  assert.match(helper, /errorName !== 'NotReadableError'/);
  assert.match(helper, /if \\(!isCurrentImageSelection\\(context\\)\\) return null;/);
  assert.match(helper, /readAsArrayBuffer\\(file\\)/);
  assert.doesNotMatch(helper, /file\\.name|file\\.webkitRelativePath|console\\.log/);
  const uploadStart = inventory.indexOf('async function uploadImageToSlot');
  const uploadEnd = inventory.indexOf('function initImageUploadHandler', uploadStart);
  const upload = inventory.slice(uploadStart, uploadEnd);
  assert.match(upload, /stage: err && err.stage \\|\\| 'decode-or-stage'/);
  assert.match(upload, /mimeType: String\\(file\\.type \\|\\| 'unknown'\\)/);
  assert.match(upload, /sizeBytes: Number\\(file\\.size\\) \\|\\| 0/);
  assert.doesNotMatch(upload, /file\\.name/);
});

test('image bitmap and canvas resources are released when drawing or encoding fails', () => {
  assert.match(appSource, /const closeBitmap = \\(\\) =>/);
  assert.match(appSource, /finally \\{\\s*closeBitmap\\(\\);\\s*\\}/);
  assert.match(appSource, /const releaseCanvas = \\(\\) =>/);
  assert.match(appSource, /canvas\\.width = 0; canvas\\.height = 0/);
});

test('changed browser JavaScript files parse without syntax errors', () => {
  const vm = require('node:vm');
  for (const file of ['appss.js', 'inventory.js', 'indexeddb_sync.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotThrow(() => new vm.Script(source, { filename: file }), file + ' must parse');
  }
});


test('coalesced offline product edits upload only the newest images and clean every superseded Blob after apply', () => {
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(sync, /latestProductImageEntryById/);
  assert.match(sync, /mergedSupersededRefs/);
  assert.match(sync, /olderImageEntry\.supersededRefs/);
  assert.match(sync, /var refsToClear = \[\]/);
  assert.match(sync, /refsToClear = refsToClear\.concat\(appliedImageRef\.supersededRefs\)/);
  assert.match(sync, /finalizePendingImageHandoff\(userId, appliedRow\.id, appliedRefId, durableImageUrl\)/);
});


test('product deletion removes its sales history atomically and never queues stock reversals for deleted products', () => {
  const inventory = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const sync = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const migration = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000700_delete_product_sales_atomically.sql'),
    'utf8'
  );
  const deleteStart = inventory.indexOf('async function removeProduct');
  const deleteEnd = inventory.indexOf('function initToggleAddFormHandler', deleteStart);
  const deleteFlow = inventory.slice(deleteStart, deleteEnd);
  assert.doesNotMatch(deleteFlow, /type: 'removeSale'/);
  assert.match(migration, /delete from public\.sales s[\s\S]*?s\.product_id = p_product_id[\s\S]*?delete from public\.products/i);
  assert.match(sync, /Sale not found[\s\S]*?doneActIds\.push\(reverseAct\.id\)/);
});

test('sale reversal request IDs are bound to one sale and use the stock RPC result shape', () => {
  const mapping = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000500_bind_sale_reversal_request_ids.sql'),
    'utf8'
  );
  const typing = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261130000600_fix_sale_reversal_result_record.sql'),
    'utf8'
  );
  assert.match(mapping, /product_sale_reversals_v3/);
  assert.match(mapping, /request_id already used by another stock mutation/);
  assert.match(mapping, /v_reversal\.sale_id <> p_sale_id/);
  assert.match(typing, /v_stock_result record/);
  assert.match(typing, /v_stock_result\.resulting_qty/);
  assert.doesNotMatch(typing, /v_stock public\.product_stock_mutations_v3%rowtype/);
});


test('restock and sale/undo stock actions use durable UUID request IDs', () => {
  const app = appSource;
  assert.ok((app.match(/requestId: noteUid\(\)/g) || []).length >= 4,
    'restock, sale, undo-restock and undo-sale must all use the in-scope UUID helper');
  assert(!app.includes('app().newRequestId'),
    'appss.js must not reference the private inventory.js app() bridge');
  assert(!app.includes("item: { productId: productId, qty: qty, requestId: uid() }"),
    'restock must not queue non-UUID request IDs');
  assert(!app.includes("requestId: newSale.id })"),
    'sale must not use the product/sale text ID as its mutation request ID');
});

test('cloud pull cannot roll a confirmed product mutation back to an older server version', () => {
  const app = appSource;
  assert(app.includes('serverUpdatedAt: p.updated_at ? new Date(p.updated_at).getTime() : null'),
    'cloud products must retain authoritative serverUpdatedAt');
  assert(app.includes('cloudServerMs < localServerMs'),
    'cloud merge must reject an older server version than the local confirmed mutation');
  assert(app.includes('A successful mutation is authoritative at the server timestamp returned'),
    'version barrier must be documented at the merge point');
});


test('pending sale and reversal actions protect the affected product from stale cloud stock', () => {
  const source = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  const start = source.indexOf('function getPendingProductIds(');
  const end = source.indexOf('async function fetchAllRows(', start);
  assert.ok(start >= 0 && end > start, 'pending product protection helper must be present');

  const vm = require('node:vm');
  const sandbox = {};
  vm.runInNewContext(
    source.slice(start, end) + '\nthis.getPendingProductIds = getPendingProductIds;',
    sandbox
  );

  const result = sandbox.getPendingProductIds([
    { type: 'addSale', item: { id: 'sale-1', productId: 'product-sale' } },
    { type: 'removeSale', item: { id: 'sale-2', productId: 'product-reversal' } },
    { type: 'updateProduct', item: { id: 'product-edit' } },
    { type: 'addStock', item: { productId: 'product-restock' } },
    { type: 'removeProduct', item: { id: 'product-delete' } }
  ]);

  assert.deepEqual(Array.from(result).sort(), [
    'product-delete',
    'product-edit',
    'product-restock',
    'product-reversal',
    'product-sale'
  ]);
});

test('pending sale additions survive pulls and pending sale removals are not resurrected', () => {
  const source = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  const start = source.indexOf('function mergeSalesWithPendingMutations(');
  const end = source.indexOf('function initApp()', start);
  assert.ok(start >= 0 && end > start, 'sales reconciliation helper must be present');
  const vm = require('node:vm');
  const sandbox = {};
  vm.runInNewContext(
    source.slice(start, end) + '\nthis.mergeSalesWithPendingMutations = mergeSalesWithPendingMutations;',
    sandbox
  );

  const result = sandbox.mergeSalesWithPendingMutations(
    [
      { id: 'history', ts: 10 },
      { id: 'undo-me', ts: 900 },
      { id: 'stale-local', ts: 900 }
    ],
    [
      { id: 'undo-me', ts: 900 },
      { id: 'server-sale', ts: 950 }
    ],
    [
      { type: 'addSale', item: { id: 'pending-sale', productId: 'p1', qty: 1, ts: 925 } },
      { type: 'removeSale', item: { id: 'undo-me' } }
    ],
    100
  );
  const ids = JSON.parse(JSON.stringify(result)).map(sale => sale.id).sort();
  assert.deepEqual(ids, ['history', 'pending-sale', 'server-sale']);
});

test('stock request ID upgrade is executable code, not swallowed by a comment', () => {
  const source = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const start = source.indexOf('for (var si = 0; si < stockSerial.length');
  const end = source.indexOf('for (var sai = 0; sai < saleIntentSerial.length', start);
  const stockLines = source.slice(start, end).split('\n');
  const declaration = stockLines.find(line => line.includes('var requestId = await ensureActionRequestId(act)'));
  assert.ok(declaration, 'stock intents must persist a valid UUID before the RPC');
  assert.match(declaration, /^\s*var requestId = await ensureActionRequestId\(act\);\s*$/);
});


test('cloud reconciliation waits for IndexedDB queue writes before taking its pending snapshot', async () => {
  const source = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const start = source.indexOf('var pendingQueueWriteCount = 0;');
  const end = source.indexOf('function schedulePendingSync()', start);
  assert.ok(start >= 0 && end > start, 'queue-write barrier helpers must be present');
  const vm = require('node:vm');
  const sandbox = {
    window: { qsdb: { getAllPending: async () => [] } },
    setTimeout,
    clearTimeout
  };
  vm.runInNewContext(
    source.slice(start, end) +
      '\nthis.getStablePendingActions = getStablePendingActions;' +
      '\nthis.finishPendingQueueWrite = finishPendingQueueWrite;',
    sandbox
  );

  let reads = 0;
  sandbox.window.qsdb.getAllPending = async () => {
    reads += 1;
    if (reads === 1) {
      // Simulate an addPendingChange that began before the first read but whose
      // IndexedDB open/commit finishes while reconciliation is taking a snapshot.
      sandbox.pendingQueueWriteCount = 1;
      setTimeout(() => sandbox.finishPendingQueueWrite(), 0);
      return [];
    }
    return [{ id: 42, type: 'addSale' }];
  };

  const result = await sandbox.getStablePendingActions('vendor-id');
  assert.equal(reads, 2, 'the first snapshot must be retried after the in-flight write commits');
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'addSale');
});

test('queue writes are registered before IndexedDB open and both sync paths use stable snapshots', () => {
  const idbSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const addStart = idbSource.indexOf('addPendingChange: async function (action) {');
  const addEnd = idbSource.indexOf('getStablePending: getStablePendingActions', addStart);
  const addPending = idbSource.slice(addStart, addEnd);
  assert.ok(addPending.indexOf('pendingQueueWriteCount += 1') < addPending.indexOf('await getDb()'),
    'queue writes must be visible to reconciliation before awaiting IndexedDB open');
  assert.match(idbSource, /var allPending = await getStablePendingActions\(\)/);
  const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
  assert.match(appSource, /typeof window\.qsdb\.getStablePending === 'function'/);
});


test('product edit and add queue payload variables remain in the async handler scope', () => {
  const source = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const start = source.indexOf("addProductBtn.addEventListener('click', async function () {");
  const end = source.indexOf('if (cancelProductBtn)', start);
  assert.ok(start >= 0 && end > start, 'product save handler must be present');
  const handler = source.slice(start, end);
  assert.match(handler, /let product, syncType, expectedUpdatedAt = null, stockDelta = null, _queuedLocalImageRefs = null;/);
  assert.match(handler, /expectedUpdatedAt = _existing &&/);
  assert.match(handler, /_queuedLocalImageRefs = \{/);
  assert.doesNotMatch(handler, /const expectedUpdatedAt =/);
  assert.doesNotMatch(handler, /const _queuedLocalImageRefs =/);
});


test('product updates carry an explicit stock delta so metadata edits cannot replay sale quantity', () => {
  const inventorySource = fs.readFileSync(path.join(root, 'inventory.js'), 'utf8');
  const handlerStart = inventorySource.indexOf("let product, syncType, expectedUpdatedAt = null, stockDelta = null");
  assert.ok(handlerStart >= 0, 'product save handler must calculate stock delta');
  const handlerEnd = inventorySource.indexOf("if (cancelProductBtn)", handlerStart);
  assert.ok(handlerEnd > handlerStart, 'product save handler scope must be present');
  const handler = inventorySource.slice(handlerStart, handlerEnd);
  assert.match(handler, /stockDelta = qty - Number\(_existing && _existing\.qty \|\| 0\)/);
  const queueSourceStart = inventorySource.indexOf("if (syncType === 'updateProduct' && expectedUpdatedAt != null)");
  assert.ok(queueSourceStart >= 0, 'update product queue payload must be present');
  const queueSource = inventorySource.slice(queueSourceStart, queueSourceStart + 320);
  assert.match(queueSource, /queuedProduct\.stockDelta = Number\(stockDelta \|\| 0\)/);

  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  assert.match(syncSource, /stock_delta: p\.stockDelta != null \? Math\.trunc\(Number\(p\.stockDelta\)\) : null/);
});

test('product RPC correction migration is tracked and protects stock ordering', () => {
  const migrationDir = path.join(root, 'supabase', 'migrations');
  const migrationFiles = fs.existsSync(migrationDir)
    ? fs.readdirSync(migrationDir).filter(name => name.includes('fix_product_upsert_conflict_and_stock_delta'))
    : [];
  assert.equal(migrationFiles.length, 1, 'product upsert correction migration must be tracked exactly once');
  const sql = fs.readFileSync(path.join(migrationDir, migrationFiles[0]), 'utf8');
  assert.match(sql, /on conflict on constraint products_pkey do nothing/i);
  assert.match(sql, /v_stock_delta integer/i);
  assert.match(sql, /when v_stock_delta is not null then v_existing_qty \+ v_stock_delta/i);
  assert.match(sql, /raise exception 'Insufficient stock'/i);
});


test('product edit migration qualifies the products id/user/version predicates', () => {
  const migrationDir = path.join(root, 'supabase', 'migrations');
  const files = fs.readdirSync(migrationDir).filter(name =>
    name.includes('fix_product_edit_id_ambiguity')
  );
  assert.equal(files.length, 1, 'product edit ambiguity migration must be tracked exactly once');
  const sql = fs.readFileSync(path.join(migrationDir, files[0]), 'utf8');
  assert.match(sql, /update public\.products as pr/i);
  assert.match(sql, /where pr\.id = v_product_id/i);
  assert.match(sql, /and pr\.user_id = v_uid/i);
  assert.match(sql, /date_trunc\('milliseconds', pr\.updated_at\)/i);
  assert.doesNotMatch(sql, /where id = v_product_id\s+and user_id = v_uid\s+and date_trunc\('milliseconds', updated_at\)/i);
});

test('product edit sync preserves add-product absolute quantity semantics', () => {
  const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');
  const productSwitchStart = syncSource.indexOf("case 'addProduct':");
  const productSwitchEnd = syncSource.indexOf("case 'removeProduct':", productSwitchStart);
  const productSwitch = syncSource.slice(productSwitchStart, productSwitchEnd);
  assert.ok(productSwitchStart >= 0 && productSwitchEnd > productSwitchStart);
  assert.match(productSwitch, /stock_delta: p\.stockDelta != null \? Math\.trunc\(Number\(p\.stockDelta\)\) : null/);
  assert.match(productSwitch, /qty: p\.qty/);
  assert.match(productSwitch, /expected_updated_at: p\.expectedUpdatedAt/);
});


test('marketplace memo is seeded only after cached-snapshot reconciliation completes', () => {
  const source = fs.readFileSync(path.join(root, 'search.html'), 'utf8');
  const start = source.indexOf('var _cachedItems = _snapshot.items.slice();');
  const end = source.indexOf('          return;', start);
  assert.ok(start >= 0 && end > start, 'cached marketplace snapshot path must be present');
  const cachedPath = source.slice(start, end);
  assert.doesNotMatch(cachedPath, /_memo\.set\('home', _cachedItems\)/,
    'an unverified persisted snapshot must not be marked as a completed in-session memo');
  assert.match(cachedPath, /reconcileMarketSnapshot\(_snapshot\)\.then/);
  assert.match(cachedPath, /if \(!result \|\| seq !== _navSeq\) return;/);
  assert.match(cachedPath, /_memo\.set\('home', result\.items \|\| _cachedItems\)/,
    'memo should be seeded only after the current navigation receives reconciliation');
});


test('storefront startup uses a bounded Supabase CDN fallback and never mislabels client-load failure as no internet', () => {
  assert.match(indexHtml, /<script src="supabase-loader\.js"><\/script>/);
  assert.doesNotMatch(indexHtml, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
  assert.match(supabaseLoaderSource, /cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.105\.4/);
  assert.match(supabaseLoaderSource, /unpkg\.com\/@supabase\/supabase-js@2\.105\.4/);
  assert.match(supabaseLoaderSource, /}, 7000\)/);
  assert.match(catalogSource, /Storefront could not connect to its data service/);
  assert.doesNotMatch(catalogSource, /No internet connection\. Please connect and try again\./);
});

test('WhatsApp checkout remains a direct user-gesture navigation, not a storefront loading state', () => {
  const start = catalogSource.indexOf('  function doCheckout(storeName) {');
  const end = catalogSource.indexOf('  /* ── 15. LIGHTBOX', start);
  assert.ok(start >= 0 && end > start, 'WhatsApp checkout function must remain identifiable');
  const checkout = catalogSource.slice(start, end);
  assert.match(checkout, /window\.open\(href, '_blank', 'noopener,noreferrer'\)/);
  assert.doesNotMatch(checkout, /showError|setTimeout|classList\.add\(['"]loading/);
});
