'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.resolve(__dirname, '..', 'appss.js'), 'utf8');

test('new account passwords require at least eight characters', () => {
  assert.match(app, /if \(!pass \|\| pass\.length < 8\) \{ toast\('Password must be at least 8 characters'[\s\S]*?signupPass/);
});

test('password reset enforces the same eight-character minimum', () => {
  assert.match(app, /if \(!newPass \|\| newPass\.length < 8\) \{ toast\('Password must be at least 8 characters'[\s\S]*?newPassEl/);
});

test('existing six-character passwords are not blocked at sign-in', () => {
  assert.match(app, /if \(!pass \|\| pass\.length < 6\) \{ toast\('Password must be at least 6 characters'[\s\S]*?loginPass/);
});
