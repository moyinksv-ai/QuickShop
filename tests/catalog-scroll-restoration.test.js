'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const catalogSource = fs.readFileSync(path.join(__dirname, '..', 'catalog.js'), 'utf8');

function extractScrollLock(source) {
  const start = source.indexOf('function lockCatalogScroll()');
  const end = source.indexOf('// Image transform', start);
  assert.ok(start >= 0 && end > start, 'catalog scroll-lock functions must exist');
  return source.slice(start, end);
}

test('catalog overlay restores the captured scroll position after body unlock', () => {
  const frames = [];
  const scrollCalls = [];
  const body = { style: {
    position: 'relative', top: '3px', left: '2px',
    right: '4px', width: '98%', overflow: 'auto'
  } };
  const root = { style: { scrollBehavior: 'smooth' } };
  const behaviorAtScroll = [];
  const sandbox = {
    document: { body, documentElement: root },
    window: {
      scrollY: 517,
      pageYOffset: 517,
      requestAnimationFrame: callback => frames.push(callback),
      scrollTo: (x, y) => {
        scrollCalls.push([x, y]);
        behaviorAtScroll.push(root.style.scrollBehavior);
      }
    },
    _overlayLockDepth: 0,
    _overlayScrollY: 0,
    _bodyLockSnapshot: null
  };
  vm.runInNewContext(extractScrollLock(catalogSource) +
    '\nthis.lock = lockCatalogScroll; this.unlock = unlockCatalogScroll;', sandbox);

  sandbox.lock();
  assert.equal(body.style.position, 'fixed');
  assert.equal(body.style.top, '-517px');
  sandbox.unlock();

  assert.equal(body.style.position, 'relative');
  assert.equal(body.style.top, '3px');
  assert.deepEqual(scrollCalls, [], 'scroll restoration must wait until the next frame');
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(scrollCalls, [[0, 517]]);
  assert.deepEqual(behaviorAtScroll, ['auto'],
    'restoration must override smooth-scroll styling while the position is applied');
  assert.equal(root.style.scrollBehavior, 'smooth',
    'the page scroll preference must be restored after the immediate jump');
});

test('nested catalog overlays keep the body locked until the final overlay closes', () => {
  const frames = [];
  const body = { style: {} };
  const sandbox = {
    document: { body },
    window: {
      scrollY: 240,
      pageYOffset: 240,
      requestAnimationFrame: callback => frames.push(callback),
      scrollTo: () => {}
    },
    _overlayLockDepth: 0,
    _overlayScrollY: 0,
    _bodyLockSnapshot: null
  };
  vm.runInNewContext(extractScrollLock(catalogSource) +
    '\nthis.lock = lockCatalogScroll; this.unlock = unlockCatalogScroll;', sandbox);

  sandbox.lock();
  sandbox.lock();
  sandbox.unlock();
  assert.equal(body.style.position, 'fixed');
  assert.equal(frames.length, 0);
  sandbox.unlock();
  assert.equal(body.style.position, '');
  assert.equal(frames.length, 1);
});
