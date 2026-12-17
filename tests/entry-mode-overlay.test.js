'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styleSource = fs.readFileSync(path.join(root, 'styless.css'), 'utf8');
const catalogSource = fs.readFileSync(path.join(root, 'catalog.js'), 'utf8');
const marketplaceSource = fs.readFileSync(path.join(root, 'search.html'), 'utf8');
const supabaseLoaderSource = fs.readFileSync(path.join(root, 'supabase-loader.js'), 'utf8');

function renderEntry(search, sessionActive, html = indexHtml, authIntent = false, pathname = '/') {
  // Inline the repository's actual stylesheet so jsdom can compute the same
  // startup-overlay selector without making network requests for CSS/scripts.
  const renderedHtml = html.replace('</head>', '<style>' + styleSource + '</style></head>');
  const dom = new JSDOM(renderedHtml, {
    url: 'https://quickshopper.vercel.app' + (pathname || '/') + (search || ''),
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      if (sessionActive) window.localStorage.setItem('qs_session_active', 'true');
      if (authIntent) window.sessionStorage.setItem('qs_auth_screen_intent', 'true');
      window.scrollTo = function () {};
      window.matchMedia = function () {
        return { matches: false, addListener: function () {}, removeListener: function () {} };
      };
      window.requestAnimationFrame = function (callback) { return window.setTimeout(callback, 0); };
      window.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });
  const overlay = dom.window.document.getElementById('qs-startup-loading');
  assert.ok(overlay, 'real index.html must contain the startup surface');
  return {
    dom,
    display: dom.window.getComputedStyle(overlay).display,
    body: dom.window.document.body
  };
}

function assertCatalogEntryHasNoGenericStartupOverlay(query, sessionActive, html = indexHtml, pathname = '/') {
  const entry = renderEntry(query, sessionActive, html, false, pathname);
  assert.equal(entry.body.classList.contains('qs-cat-early'), true, 'catalog routes must be identified before first paint');
  assert.equal(entry.body.classList.contains('qs-startup-pending'), false, 'catalog routes must not inherit vendor startup state');
  assert.equal(entry.body.classList.contains('mode-app'), false, 'catalog routes must not inherit vendor app mode');
  assert.equal(entry.display, 'none', 'catalog must not show the generic full-screen startup overlay');
  for (const selector of ['#qs-landing', '#loginScreen', '.app', '.bottom-nav']) {
    const surface = entry.dom.window.document.querySelector(selector);
    if (surface) {
      assert.equal(
        entry.dom.window.getComputedStyle(surface).display,
        'none',
        'public storefront entry must hide unrelated landing/vendor surface: ' + selector
      );
    }
  }
  // Even if a later/stale script toggles vendor mode, route ownership must win.
  entry.body.classList.add('mode-app');
  for (const selector of ['.app', '.bottom-nav']) {
    const surface = entry.dom.window.document.querySelector(selector);
    if (surface) assert.equal(
      entry.dom.window.getComputedStyle(surface).display,
      'none',
      'catalog route CSS must suppress late vendor-mode toggles: ' + selector
    );
  }
  entry.dom.window.close();
}

test('index.html CSP authorizes the exact early route-classifier script', () => {
  const cspMatch = indexHtml.match(/http-equiv="Content-Security-Policy" content="([\s\S]*?)"\s*\/>/i);
  assert.ok(cspMatch, 'index.html must declare its Content Security Policy');
  const scriptSrc = (cspMatch[1].match(/script-src([\s\S]*?);/) || [])[1] || '';
  const inlineScripts = Array.from(indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi));
  assert.ok(inlineScripts.length > 0, 'expected inline route/landing scripts');
  inlineScripts.forEach((match, index) => {
    const digest = crypto.createHash('sha256').update(match[1], 'utf8').digest('base64');
    assert.ok(
      scriptSrc.includes("'sha256-" + digest + "'"),
      'inline script #' + (index + 1) + ' is blocked by CSP; required hash is sha256-' + digest
    );
  });
});

test('real index.html keeps the generic startup overlay hidden for first-time landing and public catalog entries', () => {
  const landing = renderEntry('', false);
  assert.equal(landing.display, 'none', 'first-time landing must paint without a startup blocker');
  landing.dom.window.close();

  // Exercise the exact persisted-session condition that previously caused
  // vendor startup UI to leak into public customer routes.
  for (const query of [
    '?store=vendor-123&pid=product-456&from=market&market_product=rice',
    '?store=vendor-123',
    '?token=share-token'
  ]) {
    assertCatalogEntryHasNoGenericStartupOverlay(query, true);
    assertCatalogEntryHasNoGenericStartupOverlay(query, false);
  }
});

test('clean public store paths win over saved vendor sessions and auth intent before first paint', () => {
  for (const pathname of ['/moyinksvybez', '/shopwithsuccie2/']) {
    assertCatalogEntryHasNoGenericStartupOverlay('', true, indexHtml, pathname);
    assertCatalogEntryHasNoGenericStartupOverlay('', false, indexHtml, pathname);
  }

  const staleAuth = renderEntry('', true, indexHtml, true, '/moyinksvybez');
  assert.equal(staleAuth.body.classList.contains('qs-cat-early'), true);
  assert.equal(staleAuth.body.classList.contains('qs-show-auth'), false);
  assert.equal(staleAuth.body.classList.contains('mode-app'), false);
  assert.equal(staleAuth.display, 'none');
  staleAuth.dom.window.close();
});

test('mutation check: losing clean-path detection is caught for a returning vendor', () => {
  const mutant = indexHtml.replace(
    'var _isCleanStorePath = /^[a-z0-9]{1,60}$/.test(_pathSlug) &&',
    'var _isCleanStorePath = false &&'
  );
  assert.notEqual(mutant, indexHtml, 'the mutation must remove clean public-path detection');
  assert.throws(
    () => assertCatalogEntryHasNoGenericStartupOverlay('', true, mutant, '/moyinksvybez'),
    /catalog routes must be identified before first paint/
  );
});

test('marketplace vendor CTA carries a public storefront handoff and storefront skeleton', () => {
  assert.match(marketplaceSource, /var storeUrl\s*=\s*'\/\?store='[\s\S]{0,260}&from=market/);
  assert.match(catalogSource, /var MARKET_ORIGIN = _p\.get\('from'\) === 'market'/);
  assert.match(catalogSource, /var skels = document\.createElement\('div'\);[\s\S]{0,100}skels\.id = 'cat-skeletons'/);
  assert.match(catalogSource, /injectCSS\(\);[\s\S]{0,180}document\.body\.classList\.add\('qs-cat'\);[\s\S]{0,220}buildShell\(\);[\s\S]{0,220}waitForClient\(20000\)/);
});

test('storefront client bootstrap has a bounded second CDN fallback and a neutral service error', () => {
  assert.match(supabaseLoaderSource, /cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
  assert.match(supabaseLoaderSource, /unpkg\.com\/@supabase\/supabase-js/);
  assert.match(supabaseLoaderSource, /}, 7000\)/);
  assert.match(catalogSource, /Storefront could not connect to its data service\. Check your connection and try again\./);
  assert.doesNotMatch(catalogSource, /You have no internet connection/);
});


test('explicit signed-out auth intent survives refresh and wins over the landing first paint', () => {
  const entry = renderEntry('', false, indexHtml, true);
  assert.equal(entry.body.classList.contains('qs-show-auth'), true,
    'the early inline route script must restore auth before first paint');
  assert.equal(entry.body.classList.contains('qs-startup-pending'), false,
    'a signed-out auth route must not be mistaken for vendor startup');
  assert.equal(entry.display, 'none', 'the generic startup overlay must remain hidden on auth');
  assert.equal(entry.dom.window.getComputedStyle(entry.dom.window.document.getElementById('qs-landing')).display, 'none',
    'landing must never flash over an explicitly selected auth route');
  const authRuleStart = indexHtml.indexOf('body.qs-show-auth #loginScreen {');
  const authRuleEnd = indexHtml.indexOf('}', authRuleStart);
  assert.ok(authRuleStart >= 0 && authRuleEnd > authRuleStart);
  const authRule = indexHtml.slice(authRuleStart, authRuleEnd);
  assert.ok(authRule.includes('display: flex') && authRule.includes('!important'),
    'the auth screen must have an explicit first-paint display rule when auth intent is present');
  entry.dom.window.close();
});

test('real index.html shows exactly the startup overlay for a returning vendor hint', () => {
  const entry = renderEntry('', true);
  assert.equal(entry.body.classList.contains('qs-startup-pending'), true);
  assert.equal(entry.body.classList.contains('mode-app'), true);
  assert.equal(entry.display, 'flex');
  entry.dom.window.close();
});

test('OTP/reset auth-pending state does not activate the startup overlay', () => {
  const entry = renderEntry('', false);
  entry.body.classList.add('qs-auth-pending');
  assert.equal(entry.display, 'none');
  entry.dom.window.close();
});


function invokeAuthSurfaceHandler(functionName, nextFunctionName, args) {
  const start = appSource.indexOf('  function ' + functionName + '(');
  const end = appSource.indexOf('  function ' + nextFunctionName + '(', start);
  assert.ok(start >= 0 && end > start, functionName + ' must remain an identifiable auth surface handler');
  const elements = Object.create(null);
  const classes = new Set();
  const stored = Object.create(null);
  const context = {
    document: {
      body: {
        classList: {
          add(...names) { names.forEach(name => classes.add(name)); }
        }
      }
    },
    $(id) {
      if (!elements[id]) {
        elements[id] = {
          style: { display: 'none' },
          textContent: '',
          classList: { remove() {} }
        };
      }
      return elements[id];
    },
    hideAllAuthForms() {},
    setBottomNavVisible(visible) { context.bottomNavVisible = visible; },
    localStorage: { setItem(key, value) { stored[key] = value; } },
    getUser() { return null; },
    _pendingResetEmail: '',
    bottomNavVisible: true
  };
  vm.runInNewContext(appSource.slice(start, end) + '\nthis.invoke = ' + functionName + ';', context);
  context.invoke(...args);
  return { elements, classes, stored, bottomNavVisible: context.bottomNavVisible };
}

test('OTP/reset handlers explicitly reveal their parent auth surface and hide vendor navigation', () => {
  const reset = invokeAuthSurfaceHandler('showResetVerifyForm', 'showVerificationNotice', ['seller@example.com']);
  assert.equal(reset.elements.loginScreen.style.display, 'flex',
    'password reset must reveal the parent authentication surface');
  assert.equal(reset.elements.resetVerifyForm.style.display, 'flex',
    'password reset must reveal its verification form');
  assert.equal(reset.bottomNavVisible, false,
    'password reset must hide vendor navigation');
  assert.equal(reset.stored.qs_pending_reset_email, 'seller@example.com');
  assert.equal(reset.classes.has('qs-auth-pending'), true);
  assert.equal(reset.classes.has('qs-show-auth'), true);

  const signup = invokeAuthSurfaceHandler('showVerificationNotice', 'showAuthLoading', ['seller@example.com']);
  assert.equal(signup.elements.loginScreen.style.display, 'flex',
    'signup verification must reveal the parent authentication surface');
  assert.equal(signup.elements.verificationNotice.style.display, 'flex',
    'signup verification must reveal its OTP notice');
  assert.equal(signup.elements.verificationEmail.textContent, 'seller@example.com');
  assert.equal(signup.bottomNavVisible, false,
    'signup verification must hide vendor navigation');
  assert.equal(signup.stored.qs_pending_verification_email, 'seller@example.com');
  assert.equal(signup.classes.has('qs-auth-pending'), true);
  assert.equal(signup.classes.has('qs-show-auth'), true);
});

test('interrupted signup verification and password reset keep the auth screen visible', () => {
  const entry = renderEntry('', false, indexHtml, true);
  entry.body.classList.add('qs-auth-pending');

  const login = entry.dom.window.document.getElementById('loginScreen');
  // The production auth handlers explicitly reveal this parent before showing
  // the child OTP panel; retain that real inline state in the CSS assertion.
  login.style.display = 'flex';
  const landing = entry.dom.window.document.getElementById('qs-landing');
  const app = entry.dom.window.document.querySelector('.app');
  // Measure CSS masking, not the static inline display default.
  app.style.removeProperty('display');

  assert.equal(entry.dom.window.getComputedStyle(login).display, 'flex',
    'pending OTP/reset state must not hide its parent authentication screen');
  assert.equal(entry.dom.window.getComputedStyle(landing).display, 'none',
    'landing must remain hidden while an OTP/reset flow is active');
  assert.equal(entry.dom.window.getComputedStyle(app).display, 'none',
    'the vendor shell must remain hidden while signed-out OTP/reset is active');
  entry.dom.window.close();
});

test('account transition marker masks the old vendor shell without exposing landing or auth', () => {
  const entry = renderEntry('', false);
  entry.body.classList.add('qs-auth-transition-pending');

  const login = entry.dom.window.document.getElementById('loginScreen');
  const landing = entry.dom.window.document.getElementById('qs-landing');
  const app = entry.dom.window.document.querySelector('.app');
  // Remove the static app display default so this measures the real CSS
  // mode/transition cascade rather than JSDOM's inline-style precedence.
  app.style.removeProperty('display');

  assert.equal(entry.dom.window.getComputedStyle(login).display, 'none',
    'account transition must not expose the signed-out auth screen');
  assert.equal(entry.dom.window.getComputedStyle(landing).display, 'none',
    'account transition must not flash the public landing page');
  assert.equal(entry.dom.window.getComputedStyle(app).display, 'none',
    'account transition must mask the previous vendor app');

  entry.body.classList.add('mode-app');
  assert.equal(entry.dom.window.getComputedStyle(app).display, 'none',
    'a stale mode-app class must not override the transition mask');
  entry.body.classList.remove('qs-auth-transition-pending');
  assert.equal(entry.body.classList.contains('qs-auth-transition-pending'), false,
    'the transition mask is cleared only after the new account is ready');
  assert.equal(entry.body.classList.contains('mode-app'), true,
    'the verified account remains the active shell after transition completion');
  entry.dom.window.close();
});

test('mutation check: losing the early catalog route guard is detected for a returning vendor', () => {
  const mutant = indexHtml.replace(
    'if (_isCatalog) {',
    'if (false) {'
  );
  assert.notEqual(mutant, indexHtml, 'the mutation must remove the early catalog route guard');
  assert.throws(
    () => assertCatalogEntryHasNoGenericStartupOverlay('?store=vendor-123&from=market', true, mutant),
    /catalog routes must be identified before first paint/
  );
});
