'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'appss.js'), 'utf8');

function extractFunction(name, globals) {
  const lines = appSource.split('\n');
  const start = lines.findIndex(line => line.includes('function ' + name + '('));
  assert.ok(start >= 0, name + ' must exist in appss.js');
  const end = lines.findIndex((line, index) => index > start && line === '  }');
  assert.ok(end > start, name + ' must have a complete function body');
  return vm.runInNewContext('(' + lines.slice(start, end + 1).join('\n').trim() + ')', Object.assign({ QS_STORE_UPGRADE_CUTOFF: Date.parse('2026-12-11T16:33:33Z') }, globals || {}));
}

const isExistingActiveVendor = extractFunction('isExistingActiveVendorForStoreUpgrade');
const shouldShowInvitation = extractFunction('shouldShowExistingVendorStoreUpgrade', { isExistingActiveVendorForStoreUpgrade: isExistingActiveVendor });
const shouldCheckUpgradeProfile = extractFunction('shouldCheckExistingVendorStoreUpgradeProfile');
const normalizePhone = extractFunction('normalizeQuickShopWhatsAppPhone');
const phoneSaveState = extractFunction('resolveQuickShopPhoneSaveState', { normalizeQuickShopWhatsAppPhone: normalizePhone });

const cutoff = Date.parse('2026-12-11T16:33:33Z');
const existingUser = {
  created_at: '2026-12-01T10:00:00Z',
  user_metadata: {}
};
const activeProfile = {
  is_active: true,
  is_founder: false,
  subscription_expires: '2027-01-01T00:00:00Z',
  public_slug: null
};

test('store upgrade cohort uses immutable Auth creation time, not mutable profile.created_at', () => {
  const profile = { ...activeProfile, created_at: '2027-01-01T00:00:00Z' };
  assert.equal(isExistingActiveVendor(existingUser, profile, cutoff), true);
  assert.equal(isExistingActiveVendor({ ...existingUser, created_at: '2026-12-11T16:33:33Z' }, profile, cutoff), false);
  assert.equal(isExistingActiveVendor({ ...existingUser, created_at: '2026-12-12T00:00:00Z' }, profile, cutoff), false);
  assert.equal(isExistingActiveVendor({ ...existingUser, created_at: null }, profile, cutoff), false);
});

test('only currently active and entitled existing vendors qualify', () => {
  assert.equal(isExistingActiveVendor(existingUser, activeProfile, cutoff), true);
  assert.equal(isExistingActiveVendor(existingUser, { ...activeProfile, is_active: false }, cutoff), false);
  assert.equal(isExistingActiveVendor(existingUser, { ...activeProfile, subscription_expires: '2026-12-10T00:00:00Z' }, cutoff), false);
  assert.equal(isExistingActiveVendor(existingUser, { ...activeProfile, subscription_expires: 'not-a-date' }, cutoff), false);
  assert.equal(isExistingActiveVendor(existingUser, { ...activeProfile, is_founder: true, subscription_expires: '2020-01-01T00:00:00Z' }, cutoff), true);
  assert.equal(isExistingActiveVendor(existingUser, { ...activeProfile, subscription_expires: null }, cutoff), true);
});

test('the invitation is one-time, but a dismissed vendor can still use the Settings upgrade entry', () => {
  assert.equal(shouldShowInvitation(existingUser, activeProfile, cutoff), true);
  assert.equal(shouldShowInvitation(existingUser, { ...activeProfile, public_slug: 'moys-fashion' }, cutoff), false);
  assert.equal(shouldShowInvitation({ ...existingUser, user_metadata: { qs_store_upgrade_dismissed_at: '2026-12-11T18:00:00Z' } }, activeProfile, cutoff), false);
  assert.equal(isExistingActiveVendor(existingUser, activeProfile, cutoff), true);
});

test('login profile lookup is skipped for new vendors and vendors who dismissed the invitation', () => {
  assert.equal(shouldCheckUpgradeProfile(existingUser), true);
  assert.equal(shouldCheckUpgradeProfile({ ...existingUser, created_at: '2026-12-12T00:00:00Z' }), false);
  assert.equal(shouldCheckUpgradeProfile({ ...existingUser, created_at: null }), false);
  assert.equal(shouldCheckUpgradeProfile({
    ...existingUser,
    user_metadata: { qs_store_upgrade_dismissed_at: '2026-12-11T18:00:00Z' }
  }), false);
});

test('Settings attention badge is created and returns to normal when Settings is opened', () => {
  let badge = null;
  let settingsClick = null;
  const attributes = {};
  const label = {
    querySelector() { return badge; },
    appendChild(element) { badge = element; }
  };
  const nav = {
    querySelector() { return label; },
    setAttribute(name, value) { attributes[name] = value; },
    addEventListener(name, handler) {
      assert.equal(name, 'click');
      settingsClick = handler;
    }
  };
  const fakeDocument = {
    getElementById() { return null; },
    createElement(tag) {
      assert.equal(tag, 'span');
      return {
        style: {},
        setAttribute() {},
        remove() { badge = null; }
      };
    }
  };
  const setAttention = extractFunction('setStoreUpgradeSettingsAttention', {
    $: () => nav,
    document: fakeDocument
  });

  setAttention(true);
  assert.ok(badge);
  assert.equal(badge.className, 'qs-store-upgrade-nav-badge');
  assert.equal(badge.textContent, '!');
  assert.equal(attributes['aria-label'], 'Settings — store link needs your attention');
  assert.equal(typeof settingsClick, 'function');

  settingsClick();
  assert.equal(badge, null);
  assert.equal(attributes['aria-label'], 'Settings');
});

function makeNoticeDom() {
  let notice = null;
  function element(tag) {
    return {
      tagName: tag,
      style: {},
      attributes: {},
      children: [],
      listeners: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      appendChild(child) { this.children.push(child); },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      remove() { if (this === notice) notice = null; },
      click() { if (this.listeners.click) return this.listeners.click(); }
    };
  }
  const document = {
    body: { appendChild(node) { notice = node; } },
    getElementById(id) { return notice && notice.id === id ? notice : null; },
    createElement: element
  };
  return { document, getNotice: () => notice };
}

test('login invitation is a non-blocking region and Review opens Settings', () => {
  const dom = makeNoticeDom();
  let settingsClicked = false;
  const nav = { click() { settingsClicked = true; } };
  const attention = [];
  const showNotice = extractFunction('showExistingVendorStoreUpgradeLoginNotice', {
    $: id => id === 'navSettings' ? nav : { classList: { contains: () => false } },
    document: dom.document,
    shouldShowExistingVendorStoreUpgrade: () => true,
    setStoreUpgradeSettingsAttention: value => attention.push(value)
  });
  showNotice(existingUser, activeProfile);

  const notice = dom.getNotice();
  assert.ok(notice);
  assert.equal(notice.attributes.role, 'region');
  assert.equal(notice.attributes['aria-live'], 'polite');
  assert.match(notice.style.cssText, /position:fixed/);
  const actions = notice.children[3];
  const review = actions.children.find(child => child.textContent === 'Review store details');
  assert.ok(review);
  review.click();
  assert.equal(settingsClicked, true);
  assert.equal(dom.getNotice(), null);
  assert.deepEqual(attention, [true]);
});

test('login invitation Not now persists dismissal and restores the normal Settings button', async () => {
  const dom = makeNoticeDom();
  const user = { id: 'vendor-1', email: 'vendor@example.test', user_metadata: {} };
  let savedMetadata = null;
  const attention = [];
  const toasts = [];
  const nav = { click() {} };
  const showNotice = extractFunction('showExistingVendorStoreUpgradeLoginNotice', {
    $: id => id === 'navSettings' ? nav : { classList: { contains: () => false } },
    document: dom.document,
    shouldShowExistingVendorStoreUpgrade: () => true,
    setStoreUpgradeSettingsAttention: value => attention.push(value),
    getClient: () => ({ auth: { updateUser: async ({ data }) => {
      savedMetadata = data;
      return { data: { user: { ...user, user_metadata: data } } };
    } } }),
    getUser: () => user,
    currentUser: user,
    setSupabaseUser() {},
    localStorage: { setItem() {} },
    toast: message => toasts.push(message),
    errlog() {}
  });
  showNotice(user, activeProfile);
  const notice = dom.getNotice();
  const dismiss = notice.children[3].children.find(child => child.textContent === 'Not now');
  assert.ok(dismiss);
  await dismiss.click();

  assert.ok(savedMetadata.qs_store_upgrade_dismissed_at);
  assert.equal(dom.getNotice(), null);
  assert.deepEqual(attention, [true, false]);
  assert.ok(toasts.some(message => message.includes('find your store link option in Settings')));
});

test('WhatsApp phone normalization accepts international formatting but never guesses a country code', () => {
  const formatted = normalizePhone('+234 801 234 5678');
  assert.equal(formatted.digits, '2348012345678');
  assert.equal(formatted.valid, true);
  assert.equal(formatted.reason, '');
  const dashed = normalizePhone('234-801-234-5678');
  assert.equal(dashed.digits, '2348012345678');
  assert.equal(dashed.valid, true);
  assert.equal(normalizePhone('08012345678').valid, false);
  assert.equal(normalizePhone('08012345678').reason, 'country-code');
  assert.equal(normalizePhone('+234 080 123 45678').valid, false);
  assert.equal(normalizePhone('23408012345678').reason, 'country-code');
  assert.equal(normalizePhone('234123').valid, false);
  assert.equal(normalizePhone('234123456789012345').valid, false);
});

test('phone save preserves saved numbers and backfills device-only numbers without redundant DB writes', () => {
  const saved = '2348012345678';
  const unchanged = phoneSaveState('', saved, saved);
  assert.equal(unchanged.valid, true);
  assert.equal(unchanged.digits, saved);
  assert.equal(unchanged.shouldSave, false);

  const deviceOnly = phoneSaveState('', saved, null);
  assert.equal(deviceOnly.valid, true);
  assert.equal(deviceOnly.shouldSave, true);

  const changed = phoneSaveState('+234 803 456 7890', saved, saved);
  assert.equal(changed.valid, true);
  assert.equal(changed.digits, '2348034567890');
  assert.equal(changed.shouldSave, true);

  const unchangedLegacyLocal = phoneSaveState('08012345678', '08012345678', '08012345678');
  assert.equal(unchangedLegacyLocal.valid, false);
  assert.equal(unchangedLegacyLocal.unchanged, true);
  assert.equal(unchangedLegacyLocal.shouldSave, false);

  const invalidNew = phoneSaveState('23408012345678', '', null);
  assert.equal(invalidNew.valid, false);
  assert.equal(invalidNew.unchanged, false);
  assert.equal(invalidNew.shouldSave, false);
});

test('store upgrade allocates only through the authenticated allocator and preserves blank phone fields', () => {
  assert.match(appSource, /sb\.rpc\('qs_get_or_create_public_slug'\)/);
  assert.match(appSource, /if \(phoneRaw && !parsedPhone\.valid && !phoneUnchanged\)/);
  assert.match(appSource, /if \(phoneError\) throw phoneError/);
  assert.match(appSource, /if \(storeUpgradeFlow && !newBusiness\)/);
  assert.match(appSource, /Your business details were saved, but the WhatsApp number was not/);
  assert.match(appSource, /Your details were saved, but QuickShop could not create the store link yet/);
  assert.doesNotMatch(appSource, /update\(\{\s*public_slug\s*:/);
});

test('the share-catalog phone prompt explains the international format and rejects national-prefix input', () => {
  const shareSource = fs.readFileSync(path.join(__dirname, '..', 'share-catalog.js'), 'utf8');
  assert.match(shareSource, /QuickShop removes non-digit characters/);
  assert.match(shareSource, /cannot add a missing country code/);
  assert.match(shareSource, /\^\[1-9\]\\d\{6,14\}\$/);
  assert.match(shareSource, /not 08012345678 or 23408012345678/);
});
