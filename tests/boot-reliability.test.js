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


test('password login never reveals the previous vendor shell before auth-scoped hydration', () => {
  const loginStart = appSource.indexOf('const handleLoginSubmit = async (e) =>');
  const loginEnd = appSource.indexOf("loginForm.addEventListener('submit', handleLoginSubmit)", loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart, 'password login handler must be present');
  const loginHandler = appSource.slice(loginStart, loginEnd);
  assert.doesNotMatch(loginHandler, /classList\.add\(['"]mode-app['"]\)/,
    'only the verified auth-state handler may expose the vendor app shell');
  assert.doesNotMatch(loginHandler, /setItem\(['"]qs_session_active['"],\s*['"]true['"]\)/,
    'login form must not mark a session active before auth-scoped boot completes');

  const authStart = appSource.indexOf('async function handleAuthUser(user)');
  const authEnd = appSource.indexOf('let _signOutRequestInProgress', authStart);
  assert.ok(authStart >= 0 && authEnd > authStart, 'verified auth-state handler must be present');
  const authHandler = appSource.slice(authStart, authEnd);
  const hydrate = authHandler.indexOf('await Promise.race([');
  const staleGuard = authHandler.indexOf('if (!currentUser || currentUser.id !== user.id) return;', hydrate);
  const expose = authHandler.indexOf("document.body.classList.add('mode-app')");
  const scopedLoad = authHandler.indexOf('loadLocalData(user.id)');
  const sync = authHandler.indexOf('await syncCloudData(user, { force: true })');
  const postSyncGuard = authHandler.indexOf('if (!currentUser || currentUser.id !== user.id) return;', sync);
  assert.ok(hydrate >= 0 && staleGuard > hydrate && expose > staleGuard && scopedLoad > expose,
    'only the current verified user may expose the shell, after profile hydration and identity revalidation');
  assert.ok(sync > scopedLoad && postSyncGuard > sync,
    'a superseded auth callback must stop after its in-flight cloud sync resolves');
});
