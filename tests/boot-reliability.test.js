'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const boot = require('../boot-recovery.js');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const initSource = fs.readFileSync(path.join(root, 'qs-init.js'), 'utf8');
const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const bootSource = fs.readFileSync(path.join(root, 'boot-recovery.js'), 'utf8');

function memoryStorage(values) {
  return { getItem: key => Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null };
}

test('auth startup timeout is distinguishable from a resolved empty session', async () => {
  const resolved = await boot.settleWithin(Promise.resolve({ data: { session: null } }), 100);
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.value.data.session, null);

  const rejected = await boot.settleWithin(Promise.reject(new Error('offline')), 100);
  assert.equal(rejected.status, 'rejected');
  assert.match(rejected.error.message, /offline/);

  const pending = new Promise(() => {});
  const timedOut = await boot.settleWithin(pending, 5);
  assert.equal(timedOut.status, 'timeout');
});

test('offline app fallback requires offline state and an exact cached user identity match', () => {
  const valid = memoryStorage({
    qs_session_active: 'true',
    qs_last_user_id: 'vendor-1',
    qs_user_cache: JSON.stringify({ id: 'vendor-1', email: 'vendor@example.test' })
  });
  assert.equal(boot.canUseOfflineSession(valid, false), true);
  assert.equal(boot.canUseOfflineSession(valid, true), false);

  const mismatch = memoryStorage({
    qs_session_active: 'true',
    qs_last_user_id: 'vendor-1',
    qs_user_cache: JSON.stringify({ id: 'vendor-2' })
  });
  assert.equal(boot.canUseOfflineSession(mismatch, false), false);
  assert.equal(boot.canUseOfflineSession(memoryStorage({ qs_session_active: 'true' }), false), false);
});

test('script load failure and script timeout invoke recovery exactly once', async () => {
  const listeners = {};
  const script = {
    addEventListener: (name, callback) => { listeners[name] = callback; },
    removeEventListener: name => { delete listeners[name]; }
  };
  const failures = [];
  boot.watchScript(script, reason => failures.push(reason), 5);
  listeners.error();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(failures, ['network error']);

  const timedListeners = {};
  const slowScript = {
    addEventListener: (name, callback) => { timedListeners[name] = callback; },
    removeEventListener: name => { delete timedListeners[name]; }
  };
  const timeouts = [];
  const bootClears = [];
  boot.watchScript(slowScript, reason => timeouts.push(reason), 5, () => bootClears.push('late-load'));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(timeouts, ['timeout']);
  assert.equal(typeof timedListeners.load, 'function', 'late success listener must remain after timeout');
  timedListeners.load();
  assert.deepEqual(bootClears, ['late-load']);
  assert.equal(timedListeners.load, undefined, 'late success listener must clean itself up');
});

test('navigation helper caches successful HTML and returns the network response', async () => {
  let cachedPut = false;
  const networkResponse = new Response('<h1>fresh</h1>', { status: 200 });
  const caches = {
    open: async () => ({ put: async () => { cachedPut = true; } }),
    match: async () => null
  };
  const response = await boot.fetchNavigationResponse('/search.html', {
    fetch: async () => networkResponse,
    caches,
    cacheName: 'qs-test',
    timeoutMs: 50,
    AbortController,
    Response
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<h1>fresh</h1>');
  assert.equal(cachedPut, true);
});

test('navigation helper uses cached HTML for server errors and stalled requests', async () => {
  const cachedResponse = new Response('<h1>cached shell</h1>', { status: 200 });
  const caches = {
    open: async () => ({ put: async () => {} }),
    match: async () => new Response('<h1>cached shell</h1>', { status: 200 })
  };
  const serverError = await boot.fetchNavigationResponse('/search.html', {
    fetch: async () => new Response('server error', { status: 503 }),
    caches, cacheName: 'qs-test', timeoutMs: 50, AbortController, Response
  });
  assert.equal(await serverError.text(), '<h1>cached shell</h1>');

  const stalled = await boot.fetchNavigationResponse('/search.html', {
    fetch: (_request, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
    caches, cacheName: 'qs-test', timeoutMs: 5, AbortController, Response
  });
  assert.equal(await stalled.text(), '<h1>cached shell</h1>');
});

test('navigation helper does not time out a slow response when no cached fallback exists', async () => {
  const response = await boot.fetchNavigationResponse('/search.html', {
    fetch: () => new Promise(resolve => setTimeout(() => resolve(new Response('<h1>late but healthy</h1>', { status: 200 })), 25)),
    caches: { match: async () => null, open: async () => ({ put: async () => {} }) },
    cacheName: 'qs-test', timeoutMs: 5, AbortController, Response
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<h1>late but healthy</h1>');
});

test('marketplace navigation never falls back to the vendor landing document', async () => {
  const indexFallback = new Response('<h1>vendor landing</h1>', { status: 200 });
  const response = await boot.fetchNavigationResponse('/search.html', {
    fetch: () => Promise.reject(new Error('offline')),
    caches: {
      match: async key => key === '/index.html' ? indexFallback.clone() : null
    },
    cacheName: 'qs-test', timeoutMs: 5, AbortController, Response
  });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /vendor landing/);
});

test('navigation helper returns an explicit 503 when no cached shell exists', async () => {
  const response = await boot.fetchNavigationResponse('/search.html', {
    fetch: () => Promise.reject(new Error('offline')),
    caches: { match: async () => null },
    cacheName: 'qs-test', timeoutMs: 50, AbortController, Response
  });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /temporarily unavailable/);
});

function quickShopDisplayFor(classes, target) {
  const classNames = new Set(classes);
  const styleBlocks = Array.from(indexSource.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi), match => match[1]);
  let winner = null;
  let order = 0;
  for (const css of styleBlocks) {
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = match[1].split(',');
      const declarations = match[2];
      const displayMatch = declarations.match(/(?:^|;)\s*display\s*:\s*([a-z-]+)\s*(!important)?/i);
      if (!displayMatch) continue;
      for (const rawSelector of selectors) {
        const selector = rawSelector.trim();
        const parts = selector.split(/\s+/);
        if (parts.length !== 2) continue;
        const [bodySelector, targetSelector] = parts;
        const targetBase = targetSelector.replace(/:not\([^)]*\)/g, '');
        if (targetBase !== target) continue;
        const positiveClasses = Array.from(bodySelector.replace(/:not\(\.[^)]+\)/g, '').matchAll(/\.([a-zA-Z0-9_-]+)/g), item => item[1]);
        const negativeClasses = Array.from(bodySelector.matchAll(/:not\(\.([^)]+)\)/g), item => item[1]);
        if (positiveClasses.some(name => !classNames.has(name))) continue;
        if (negativeClasses.some(name => classNames.has(name))) continue;
        if (!bodySelector.startsWith('body')) continue;
        const specificity = (selector.match(/#/g) || []).length * 100 +
          (selector.match(/\./g) || []).length * 10 + (selector.match(/\bbody\b/g) || []).length;
        const candidate = {
          display: displayMatch[1].toLowerCase(),
          important: !!displayMatch[2],
          specificity,
          order: order++
        };
        if (!winner ||
            Number(candidate.important) > Number(winner.important) ||
            (candidate.important === winner.important && candidate.specificity > winner.specificity) ||
            (candidate.important === winner.important && candidate.specificity === winner.specificity && candidate.order > winner.order)) {
          winner = candidate;
        }
      }
    }
  }
  return winner ? winner.display : 'initial';
}

test('interrupted OTP and password-reset states keep the authentication surface visible', () => {
  for (const flow of ['signup-verification', 'password-reset']) {
    const classes = ['qs-show-auth', 'qs-auth-pending'];
    assert.equal(quickShopDisplayFor(classes, '#loginScreen'), 'flex', flow + ' must show the auth surface');
    assert.equal(quickShopDisplayFor(classes, '#qs-landing'), 'none', flow + ' must not show the landing page');
    assert.equal(quickShopDisplayFor(classes, '.app'), 'none', flow + ' must not expose the vendor shell');
    assert.equal(quickShopDisplayFor(classes, '.bottom-nav'), 'none', flow + ' must not expose vendor navigation');
  }
});

test('account switching masks the previous vendor shell without reusing the OTP/reset marker', () => {
  const classes = ['qs-auth-transition-pending'];
  assert.equal(quickShopDisplayFor(classes, '#loginScreen'), 'none');
  assert.equal(quickShopDisplayFor(classes, '#qs-landing'), 'none');
  assert.equal(quickShopDisplayFor(classes, '.app'), 'none');
  assert.equal(quickShopDisplayFor(classes, '.bottom-nav'), 'none');
});

test('verified account shell is visible only after account-transition masking is cleared', () => {
  assert.equal(quickShopDisplayFor(['mode-app'], '.app'), 'block');
  assert.equal(quickShopDisplayFor(['mode-app', 'qs-auth-transition-pending'], '.app'), 'none');
});

test('auth listener is installed before bounded getSession and timeout is not treated as sign-out', () => {
  const listenerPosition = appSource.indexOf('supabase.auth.onAuthStateChange((event, session) =>');
  const sessionPosition = appSource.indexOf('supabase.auth.getSession()');
  assert.ok(listenerPosition >= 0 && sessionPosition > listenerPosition);
  assert.match(appSource, /settleWithin\(getSessionPromise, 8000\)/);
  assert.match(appSource, /auth listener remains active/);
  assert.match(appSource, /canUseOfflineSession\(localStorage, navigator\.onLine\)/);
  assert.match(appSource, /currentUser = \{[\s\S]{0,100}id: cached\.id/);
  assert.match(appSource, /setSupabaseUser\(currentUser\)/);
});

test('startup recovery is reserved for returning vendors and remains separate from OTP state', () => {
  assert.match(indexSource, /id="qs-startup-loading"/);
  assert.match(indexSource, /body\.qs-startup-pending:not\(\.qs-cat-early\) #qs-startup-loading/);
  assert.match(indexSource, /localStorage\.getItem\('qs_session_active'\) === 'true'/);
  assert.doesNotMatch(indexSource, /<body class="qs-auth-pending">/);
  assert.match(appSource, /classList\.contains\('qs-startup-pending'\)/);
  assert.match(initSource, /qs-startup-pending/);
  assert.match(bootSource, /contains\('qs-startup-pending'\)/);
  assert.equal(typeof boot.settleWithin, 'function');
});

test('vendor startup watchdog never covers a public storefront, even with stale vendor state', () => {
  function runWatchdogs(classNames, initReady) {
    const timers = [];
    let recoveryPanels = 0;
    let recoveryPanel = null;
    let recoveryHeading = null;
    let recoveryDetail = null;
    const names = new Set(classNames);
    const classList = {
      contains(name) { return names.has(name); },
      add(name) { names.add(name); },
      remove(name) { names.delete(name); }
    };
    const body = {
      classList,
      children: [],
      appendChild(node) {
        recoveryPanels += 1;
        recoveryPanel = node;
        this.children.push(node);
      }
    };
    const document = {
      body,
      getElementById(id) {
        if (id === 'qs-boot-recovery') return recoveryPanel;
        if (id === 'qs-boot-recovery-title') return recoveryHeading;
        if (id === 'qs-boot-recovery-message') return recoveryDetail;
        return null;
      },
      createElement(tag) {
        const node = {
          style: {}, children: [],
          setAttribute() {}, addEventListener() {},
          appendChild(child) { this.children.push(child); },
          textContent: ''
        };
        if (tag === 'section') recoveryPanel = node;
        if (tag === 'h1') recoveryHeading = node;
        if (tag === 'p') recoveryDetail = node;
        return node;
      }
    };
    const window = {
      document,
      location: { reload() {} },
      __QS_INIT_READY: Boolean(initReady),
      setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; }
    };
    vm.runInNewContext(bootSource, {
      window,
      setTimeout() { return 1; },
      clearTimeout() {},
      Promise
    });
    timers.forEach(timer => timer.callback());
    return { panels: recoveryPanels, title: recoveryHeading && recoveryHeading.textContent };
  }

  assert.equal(
    runWatchdogs(['qs-cat-early', 'qs-startup-pending'], true).panels,
    0,
    'a storefront whose loader initialized must not receive a vendor recovery overlay'
  );
  const stalledStorefront = runWatchdogs(['qs-cat-early', 'qs-startup-pending'], false);
  assert.equal(stalledStorefront.panels, 1,
    'a genuinely stalled storefront loader must receive its own recovery surface');
  assert.equal(stalledStorefront.title, 'Storefront could not start');
  assert.equal(
    runWatchdogs(['qs-startup-pending'], false).panels,
    1,
    'a genuine returning-vendor startup failure must retain its recovery surface'
  );
});

test('storefront script loading gets a longer timeout and route-specific recovery title', () => {
  assert.match(initSource, /var scriptTimeoutMs = isCatalog \? 30000 : 15000/);
  assert.match(initSource, /isCatalog \? 'Storefront could not finish loading' : undefined/);
  assert.match(initSource, /if \(isCatalog && window\.QSBootRecovery[\s\S]{0,180}window\.QSBootRecovery\.hide\(\)/);
});

test('static and dynamically loaded scripts have bounded recovery paths', () => {
  assert.match(indexSource, /boot-recovery\.js/);
  assert.match(initSource, /QSBootRecovery\.watchScript/);
  assert.match(initSource, /window\.__QS_INIT_READY = true/);
  assert.equal(typeof boot.fetchNavigationResponse, 'function');
});

test('navigation service worker uses bounded fallback and a versioned app-shell cache', () => {
  assert.match(swSource, /importScripts\('boot-recovery\.js'\)/);
  assert.match(swSource, /fetchNavigationResponse\(request/);
  assert.match(swSource, /timeoutMs: 15000/);
  assert.match(swSource, /var CACHE_NAME\s*=\s*'qs-v2\.1\.17'/);
});

test('reduced-motion marketplace navigation bypasses the fade delay', () => {
  assert.match(initSource, /prefers-reduced-motion: reduce/);
  assert.match(initSource, /event\.stopImmediatePropagation\(\)/);
});


test('clean public store navigation uses only its exact cached document offline', async () => {
  const exact = new Response('<body class="qs-cat-early">store shell</body>', { status: 200 });
  const calls = [];
  const caches = {
    match: async key => {
      calls.push(typeof key === 'string' ? key : key.url);
      const url = typeof key === 'string' ? key : key.url;
      return url.endsWith('/shopwithsuccie') ? exact.clone() : null;
    },
    open: async () => ({ put: async () => {} })
  };
  const response = await boot.fetchNavigationResponse('https://quickshopper.vercel.app/shopwithsuccie', {
    fetch: () => Promise.reject(new Error('offline')),
    caches,
    cacheName: 'qs-test',
    timeoutMs: 5,
    AbortController,
    Response
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /qs-cat-early/);
  assert.deepEqual(calls, ['https://quickshopper.vercel.app/shopwithsuccie']);
});

test('clean public store navigation never substitutes the root landing cache', async () => {
  const root = new Response('<h1>vendor landing</h1>', { status: 200 });
  const response = await boot.fetchNavigationResponse('https://quickshopper.vercel.app/shopwithsuccie', {
    fetch: () => Promise.reject(new Error('offline')),
    caches: {
      match: async key => {
        const url = typeof key === 'string' ? key : key.url;
        return url.endsWith('/index.html') || url.endsWith('/') ? root.clone() : null;
      }
    },
    cacheName: 'qs-test',
    timeoutMs: 5,
    AbortController,
    Response
  });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /vendor landing/);
});


test('landing metadata and hero one-link emphasis match the product promise', () => {
  assert.match(indexSource, /<title>QuickShop — Your Shop\. Your Products\. One Link\.<\/title>/);
  assert.match(indexSource, /name="description" content="Create your online store with QuickShop\./);
  assert.match(indexSource, /property="og:title" content="QuickShop — Your Shop\. Your Products\. One Link\."/);
  assert.match(indexSource, /property="og:description" content="Create your online store with QuickShop\./);
  assert.match(indexSource, /name="twitter:card" content="summary"/);
  assert.match(indexSource, /name="twitter:title" content="QuickShop — Your Shop\. Your Products\. One Link\."/);
  assert.match(indexSource, /<span class="ql-one-link">One link\.<\/span>/);
  assert.match(indexSource, /\.ql-one-link\s*\{[^}]*font-size:\s*1\.23em;[^}]*color:\s*#a5b4fc;/);
  assert.match(indexSource, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*#qs-landing \.ql-one-link\s*\{\s*animation: ql-one-link-arrive/);
  assert.match(indexSource, /@keyframes ql-one-link-arrive\s*\{\s*from \{ opacity: 0; transform: translateY\(8px\); \}\s*to \{ opacity: 1; transform: translateY\(0\); \}/);
  assert.doesNotMatch(indexSource, /QuickShop — Inventory \+ Sales \+ Notes|Inventory, sales, and profits in real time/);
});

test('auth transition gate rejects delayed callbacks from another account or generation', async () => {
  const gate = boot.createAuthTransitionGate();
  const effects = [];
  let resolveA;
  let resolveB;
  const waitA = new Promise(resolve => { resolveA = resolve; });
  const waitB = new Promise(resolve => { resolveB = resolve; });

  const tokenA = gate.begin('vendor-A');
  const callbackA = (async () => {
    await waitA;
    if (gate.isCurrent(tokenA, 'vendor-A')) effects.push('vendor-A');
  })();

  const tokenB = gate.begin('vendor-B');
  const callbackB = (async () => {
    await waitB;
    if (gate.isCurrent(tokenB, 'vendor-B')) effects.push('vendor-B');
  })();

  resolveA();
  await callbackA;
  assert.deepEqual(effects, [], 'a delayed previous account must not apply after account B starts');
  resolveB();
  await callbackB;
  assert.deepEqual(effects, ['vendor-B']);

  const oldSameUserGeneration = gate.begin('vendor-A');
  gate.begin('vendor-A');
  assert.equal(gate.isCurrent(oldSameUserGeneration, 'vendor-A'), false,
    'a repeated auth event for the same user must invalidate its earlier async callback');
  const beforeSignOut = gate.begin('vendor-A');
  gate.invalidate();
  assert.equal(gate.isCurrent(beforeSignOut, 'vendor-A'), false,
    'sign-out must invalidate every pending auth callback');
});

test('auth shell is isolated, user-local state loads first, and OTP cannot expose it early', () => {
  const loginStart = appSource.indexOf('const handleLoginSubmit = async (e) =>');
  const loginEnd = appSource.indexOf("loginForm.addEventListener('submit', handleLoginSubmit)", loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart, 'password login handler must be present');
  const loginHandler = appSource.slice(loginStart, loginEnd);
  assert.doesNotMatch(loginHandler, /classList\.add\(['"]mode-app['"]\)/);
  assert.doesNotMatch(loginHandler, /setItem\(['"]qs_session_active['"],\s*['"]true['"]\)/);

  const otpStart = appSource.indexOf("const btnCheckVerification = $('btnCheckVerification')");
  const otpEnd = appSource.indexOf("const btnLogoutFromVerification", otpStart);
  assert.ok(otpStart >= 0 && otpEnd > otpStart, 'OTP verification handler must be present');
  const otpHandler = appSource.slice(otpStart, otpEnd);
  assert.doesNotMatch(otpHandler, /classList\.add\(['"]mode-app['"]\)/,
    'OTP must wait for the verified Supabase auth-state transition');
  assert.doesNotMatch(otpHandler, /setItem\(['"]qs_session_active['"],\s*['"]true['"]\)/);

  const authStart = appSource.indexOf('async function handleAuthUser(user)');
  const authEnd = appSource.indexOf('let _signOutRequestInProgress', authStart);
  assert.ok(authStart >= 0 && authEnd > authStart);
  const authHandler = appSource.slice(authStart, authEnd);
  const hydration = authHandler.indexOf('await Promise.race([');
  const hydrateGuard = authHandler.indexOf('_authTransitionGate.isCurrent(authTransitionToken, user.id)', hydration);
  const scopedLoad = authHandler.indexOf('loadLocalData(user.id)');
  const expose = authHandler.indexOf("document.body.classList.add('mode-app')");
  const sync = authHandler.indexOf('await syncCloudData(user, { force: true })');
  const syncGuard = authHandler.indexOf('_authTransitionGate.isCurrent(authTransitionToken, user.id)', sync);
  assert.ok(hydration >= 0 && hydrateGuard > hydration);
  assert.ok(scopedLoad > hydrateGuard && expose > scopedLoad,
    'the current account local snapshot and UI must be ready before exposing mode-app');
  assert.ok(sync > expose && syncGuard > sync,
    'a superseded account must stop after cloud sync resolves');
  assert.match(authHandler, /await _refClient\.rpc\('resolve_referral_code'[\s\S]{0,220}_authTransitionGate\.isCurrent/);
  assert.match(authHandler, /await _refClient\.rpc\('set_my_referrer'[\s\S]{0,220}_authTransitionGate\.isCurrent/);
  assert.match(authHandler, /await window\.qsdb\.getAllPending\(user\.id\)[\s\S]{0,220}_authTransitionGate\.isCurrent/);
  assert.match(authHandler, /previousUserId !== user\.id[\s\S]*?classList\.remove\('mode-app'\)[\s\S]*?loadLocalData\(null\)/,
    'switching identities must mask and clear the previous vendor state immediately');
  assert.match(authHandler, /_authTransitionGate\.begin\(user && user\.id\)/);
  const logoutStart = appSource.indexOf('function handleAuthLogout(options = {})');
  const logoutEnd = appSource.indexOf('function initOnlineOfflineHandlers()', logoutStart);
  assert.ok(logoutStart >= 0 && logoutEnd > logoutStart);
  assert.match(appSource.slice(logoutStart, logoutEnd), /_authTransitionGate\.invalidate\(\)/,
    'sign-out must invalidate pending auth work');
});
