'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(
  path.join(__dirname, '..', 'supabase', 'migrations', '20261212040000_separator_free_public_store_slugs.sql'),
  'utf8'
);

test('public store slugs are constrained to lowercase alphanumeric characters only', () => {
  assert.ok(migration.includes("public_slug ~ '^[a-z0-9]+$'"));
  assert.ok(!migration.includes("public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'"));
});

test('allocator concatenates name words and appends collision suffixes without separators', () => {
  assert.ok(migration.includes("regexp_replace(v_name, '[^a-zA-Z0-9]+', '', 'g')"));
  assert.ok(migration.includes("|| v_suffix::text"));
  assert.ok(migration.includes("pg_advisory_xact_lock"));
  assert.ok(migration.includes("RETURN v_existing"));
});

test('reserved paths are protected after separator removal', () => {
  assert.ok(migration.includes("'forgotpassword'"));
  assert.ok(migration.includes("v_base := v_base || 'shop'"));
});
