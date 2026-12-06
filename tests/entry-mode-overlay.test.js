'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styleSource = fs.readFileSync(path.join(root, 'styless.css'), 'utf8');

function renderEntry(search, sessionActive, html = indexHtml) {
  // Inline the repository's actual stylesheet so jsdom can compute the same
  // startup-overlay selector without making network requests for CSS/scripts.
  const renderedHtml = html.replace('</head>', '<style>' + styleSource + '</style></head>');
  const dom = new JSDOM(renderedHtml, {
    url: 'https://quickshopper.vercel.app/' + (search || ''),
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      if (sessionActive) window.localStorage.setItem('qs_session_active', 'true');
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

test('real index.html keeps startup overlay hidden for storefront and first-time landing entries', () => {
  for (const query of ['?store=vendor-slug', '?token=share-token', '']) {
    const entry = renderEntry(query, false);
    assert.equal(entry.display, 'none', 'overlay must be hidden for ' + (query || 'plain landing'));
    entry.dom.window.close();
  }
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

test('mutation check: coupling startup overlay back to qs-auth-pending is detected', () => {
  const mutant = indexHtml.replace(
    'body.qs-startup-pending:not(.qs-cat-early) #qs-startup-loading',
    'body.qs-auth-pending #qs-startup-loading'
  );
  assert.notEqual(mutant, indexHtml, 'the mutation must change the real selector');
  const entry = renderEntry('', false, mutant);
  entry.body.classList.add('qs-auth-pending');
  assert.equal(entry.display, 'flex', 'the OTP assertion would fail under this mutation');
  entry.dom.window.close();
});
