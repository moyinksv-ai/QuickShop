'use strict';

process.env.SUPABASE_URL = 'https://quickshop-test.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.PUBLIC_SITE_URL = 'https://quickshopper.vercel.app';

const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/store.js');

function responseHarness() {
  return {
    headers: {},
    statusCode: 200,
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; }
  };
}

async function invoke(req) {
  const res = responseHarness();
  await handler(req, res);
  return res;
}

test('ordinary browser navigation gets the storefront shell without an extra Supabase read', async (t) => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls += 1; throw new Error('browser must not fetch metadata'); };
  t.after(() => { global.fetch = originalFetch; });

  const res = await invoke({
    method: 'GET',
    query: { qs_store_slug: 'shopwithsuccie' },
    headers: { 'user-agent': 'Mozilla/5.0 Android' }
  });

  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<body class="qs-cat-early">/);
  assert.match(res.body, /qs-init\.js\?qs-clean=2.1.17/);
  assert.equal(calls, 0);
  assert.equal(res.headers['cache-control'], 'private, no-store');
});

test('social crawler receives escaped store metadata and an absolute image URL', async (t) => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (calls.length === 1) {
      return {
        ok: true,
        json: async () => [{
          id: 'vendor-1',
          business_name: 'Shop <Succie> & Co',
          name: 'Owner',
          tagline: 'Quality <goods> & care',
          is_active: true,
          is_founder: false,
          subscription_expires: null,
          avatar_url: null,
          public_slug: 'shopsuccie'
        }]
      };
    }
    return {
      ok: true,
      json: async () => [{
        image_url: 'https://quickshop-test.supabase.co/storage/v1/object/public/user_images/vendor-1/product.webp',
        image_url2: null
      }]
    };
  };
  t.after(() => { global.fetch = originalFetch; });

  const res = await invoke({
    method: 'GET',
    query: { qs_store_slug: 'shopsuccie' },
    headers: { 'user-agent': 'WhatsApp/2.0' }
  });

  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.pathname, '/rest/v1/public_catalog_profiles');
  assert.equal(calls[0].url.searchParams.get('public_slug'), 'eq.shopsuccie');
  assert.equal(calls[0].options.headers.apikey, 'test-anon-key');
  assert.equal(calls[1].url.pathname, '/rest/v1/public_catalog_products');
  assert.match(res.body, /<title>Shop &lt;Succie&gt; &amp; Co<\/title>/);
  assert.match(res.body, /property="og:site_name" content="Shop &lt;Succie&gt; &amp; Co"/);
  assert.match(res.body, /property="og:title" content="Shop &lt;Succie&gt; &amp; Co"/);
  assert.match(res.body, /property="og:description" content="Quality &lt;goods&gt; &amp; care/);
  assert.doesNotMatch(res.body, /Shop &lt;Succie&gt; &amp; Co — QuickShop/);
  assert.match(res.body, /property="og:title"/);
  assert.match(res.body, /property="og:description"/);
  assert.match(res.body, /property="og:image"/);
  assert.match(res.body, /name="twitter:card" content="summary_large_image"/);
  assert.match(res.body, /https:\/\/quickshopper\.vercel\.app\/shopsuccie/);
  assert.match(res.body, /product\.webp/);
  assert.doesNotMatch(res.body, /phone_number|wa\.me|234[0-9]{7,}/);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=300, stale-while-revalidate=600');
});

test('expired vendor keeps identity and avatar in social preview without querying product rows', async (t) => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return {
      ok: true,
      json: async () => [{
        id: 'vendor-expired',
        business_name: 'Expired Shop',
        tagline: 'Handpicked goods for everyday living',
        is_active: true,
        is_founder: false,
        subscription_expires: '2020-01-01T00:00:00Z',
        avatar_url: 'https://quickshop-test.supabase.co/storage/v1/object/public/user_images/vendor-expired/avatar.jpg'
      }]
    };
  };
  t.after(() => { global.fetch = originalFetch; });

  const res = await invoke({
    method: 'GET',
    query: { qs_store_slug: 'expiredshop' },
    headers: { 'user-agent': 'facebookexternalhit/1.1' }
  });

  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1, 'only the public profile identity may be fetched');
  assert.equal(calls[0].url.pathname, '/rest/v1/public_catalog_profiles');
  assert.match(res.body, /<title>Expired Shop<\/title>/);
  assert.match(res.body, /Handpicked goods for everyday living/);
  assert.match(res.body, /avatar\.jpg/);
  assert.doesNotMatch(res.body, /public_catalog_products|product image|Browse Expired Shop/);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=300, stale-while-revalidate=600');
});

test('reserved and malformed paths are rejected before metadata lookup', async (t) => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls += 1; throw new Error('must not fetch'); };
  t.after(() => { global.fetch = originalFetch; });

  for (const slug of ['api', 'market', 'search', 'admin', 'bad/name', 'bad-name', 'A-uppercase']) {
    const res = await invoke({
      method: 'GET',
      query: { qs_store_slug: slug },
      headers: { 'user-agent': 'Twitterbot' }
    });
    assert.equal(res.statusCode, 404, slug);
  }
  assert.equal(calls, 0);
});
