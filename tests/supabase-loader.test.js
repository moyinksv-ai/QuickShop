'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'supabase-loader.js'), 'utf8');

function makeLoaderHarness() {
  const scripts = [];
  const timers = [];
  const head = {
    appendChild(script) {
      script.parentNode = this;
      scripts.push(script);
    },
    removeChild(script) {
      const index = scripts.indexOf(script);
      if (index >= 0) scripts.splice(index, 1);
      script.parentNode = null;
    }
  };
  const window = {};
  const context = {
    window,
    document: { head, documentElement: head, createElement: () => ({}) },
    console: { error() {} },
    setTimeout(fn, ms) {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) { if (timer) timer.cleared = true; }
  };
  vm.runInNewContext(source, context, { filename: 'supabase-loader.js' });
  return { window, scripts, timers };
}

test('Supabase loader falls back from jsDelivr to the pinned unpkg bundle', () => {
  const h = makeLoaderHarness();

  assert.equal(h.window.__QS_SUPABASE_CDN_STATUS, 'loading');
  assert.equal(h.scripts.length, 1);
  assert.equal(h.scripts[0].src, 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.105.4');
  assert.equal(h.timers[0].ms, 7000);

  h.scripts[0].onerror();

  assert.equal(h.scripts.length, 1);
  assert.equal(h.scripts[0].src, 'https://unpkg.com/@supabase/supabase-js@2.105.4');
  assert.equal(h.timers[0].cleared, true);

  h.window.supabase = { createClient() {} };
  h.scripts[0].onload();
  assert.equal(h.window.__QS_SUPABASE_CDN_STATUS, 'ready');
  assert.equal(h.timers[1].cleared, true);
});

test('Supabase loader advances after a stalled primary CDN request', () => {
  const h = makeLoaderHarness();
  h.timers[0].fn();

  assert.equal(h.scripts.length, 1);
  assert.equal(h.scripts[0].src, 'https://unpkg.com/@supabase/supabase-js@2.105.4');
  assert.equal(h.window.__QS_SUPABASE_CDN_STATUS, 'loading');
});

test('Supabase loader reports failure after both bounded CDN attempts fail', () => {
  const h = makeLoaderHarness();
  h.scripts[0].onerror();
  assert.equal(h.scripts[0].src, 'https://unpkg.com/@supabase/supabase-js@2.105.4');
  h.scripts[0].onerror();
  assert.equal(h.window.__QS_SUPABASE_CDN_STATUS, 'failed');
  assert.equal(h.scripts.length, 0);
});
