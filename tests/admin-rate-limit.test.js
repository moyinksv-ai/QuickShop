'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.SUPABASE_URL = 'https://quickshop-test.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'test-service-role-secret';
process.env.ADMIN_PASSWORD_HASH = 'a'.repeat(64);

const handler = require('../api/admin');

function response() {
  return {
    code: 200,
    headers: {},
    payload: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.code = code; return this; },
    json(value) { this.payload = value; return this; },
    end() { this.ended = true; return this; }
  };
}

function request(token, ip = '203.0.113.42') {
  return {
    method: 'POST',
    headers: { 'x-admin-token': token, 'x-real-ip': ip, origin: 'https://quickshopper.vercel.app' },
    body: { action: 'not_a_real_admin_action' }
  };
}

test('server limiter blocks the fifth failed password attempt and sends Retry-After', async () => {
  const originalFetch = global.fetch;
  const records = new Map();
  global.fetch = async (url, options) => {
    assert.match(String(url), /\/rest\/v1\/rpc\/admin_login_rate_limit$/);
    const args = JSON.parse(options.body);
    const now = Date.now();
    let row = records.get(args.p_key_hash);
    if (args.p_success) {
      records.delete(args.p_key_hash);
      return { ok: true, json: async () => [{ blocked: false, retry_after_seconds: 0, failure_count: 0 }] };
    }
    if (row && row.blockedUntil > now) {
      return { ok: true, json: async () => [{ blocked: true, retry_after_seconds: Math.ceil((row.blockedUntil - now) / 1000), failure_count: row.count }] };
    }
    if (!row || now - row.startedAt >= 15 * 60 * 1000) row = { count: 0, startedAt: now, blockedUntil: 0 };
    row.count += 1;
    if (row.count >= 5) row.blockedUntil = now + 15 * 60 * 1000;
    records.set(args.p_key_hash, row);
    return { ok: true, json: async () => [{ blocked: row.blockedUntil > now, retry_after_seconds: row.blockedUntil > now ? 900 : 0, failure_count: row.count }] };
  };
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = response();
      await handler(request('b'.repeat(64)), res);
      assert.equal(res.code, 401, 'attempts below the threshold remain ordinary unauthorized responses');
    }
    const locked = response();
    await handler(request('b'.repeat(64)), locked);
    assert.equal(locked.code, 429);
    assert.equal(locked.headers['retry-after'], '900');
    assert.match(locked.payload.error, /Too many failed admin login attempts/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('a successful admin token clears the shared failure window', async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => [{ blocked: false, retry_after_seconds: 0, failure_count: 0 }] };
  };
  try {
    const res = response();
    await handler(request('a'.repeat(64)), res);
    assert.equal(res.code, 400, 'valid token reaches normal action validation');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].p_success, true);
    assert.match(calls[0].p_key_hash, /^[0-9a-f]{64}$/);
    assert.equal(calls[0].p_key_hash, crypto.createHmac('sha256', process.env.SUPABASE_SERVICE_KEY).update('203.0.113.42').digest('hex'));
  } finally {
    global.fetch = originalFetch;
  }
});

test('limiter storage failures fail closed before admin actions run', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, text: async () => 'storage unavailable' });
  try {
    const res = response();
    await handler(request('c'.repeat(64)), res);
    assert.equal(res.code, 503);
    assert.match(res.payload.error, /protection is temporarily unavailable/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('missing trusted edge IP fails closed without trusting forwarded headers', async () => {
  const originalFetch = global.fetch;
  let called = false;
  global.fetch = async () => { called = true; throw new Error('must not call without trusted IP'); };
  try {
    const req = request('d'.repeat(64));
    delete req.headers['x-real-ip'];
    req.headers['x-forwarded-for'] = '198.51.100.1';
    const res = response();
    await handler(req, res);
    assert.equal(res.code, 503);
    assert.equal(called, false);
  } finally {
    global.fetch = originalFetch;
  }
});
