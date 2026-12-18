import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { migrateLegacyData } from '../server/migrate-legacy.js'
import { createDatabase } from '../server/sqlite-node.js'

// Minimal copies of the legacy (pre-multi-user) per-account schema, with only the columns the migration reads.
const LEGACY_ACCOUNT_SCHEMA = `
  CREATE TABLE souvenirs (id TEXT PRIMARY KEY, name TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, collected_at TEXT);
  CREATE TABLE heroes (id TEXT PRIMARY KEY, name TEXT NOT NULL, tier TEXT NOT NULL DEFAULT '', icon_url TEXT NOT NULL DEFAULT '', unlocked INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
  CREATE TABLE app_state (id INTEGER PRIMARY KEY CHECK (id = 1), active_profile_id TEXT);
  CREATE TABLE profile_accounts (profile_id TEXT PRIMARY KEY, level INTEGER NOT NULL, points INTEGER NOT NULL, next_upgrade_cost INTEGER, points_per_win INTEGER NOT NULL DEFAULT 0, points_per_loss INTEGER NOT NULL DEFAULT 0, average_match_minutes REAL NOT NULL DEFAULT 40);
  CREATE TABLE souvenir_preferences (profile_id TEXT NOT NULL, souvenir_id TEXT NOT NULL, wishlist INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', group_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (profile_id, souvenir_id));
  CREATE TABLE account_point_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id TEXT NOT NULL DEFAULT 'default', created_at TEXT NOT NULL DEFAULT '', action_type TEXT NOT NULL, points_delta INTEGER NOT NULL, balance_after INTEGER NOT NULL, description TEXT NOT NULL, effect_type TEXT NOT NULL, effect_id TEXT NOT NULL DEFAULT '', effect_before TEXT NOT NULL, effect_after TEXT NOT NULL, reversed INTEGER NOT NULL DEFAULT 0, reversible INTEGER NOT NULL DEFAULT 1, reversal_of_id INTEGER);
`

const LEGACY_REGISTRY_SCHEMA = `
  CREATE TABLE users (id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
  CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
`

function writeFile(file, schema, setup) {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file)
  db.exec(schema)
  setup?.(db)
  db.close()
}

// Legacy data for user "alpha": a "work" profile, one completed and one retired souvenir, a hero, and a reversed transaction.
function seedAlphaAccount(db) {
  db.exec(`
    INSERT INTO profiles (id, name) VALUES ('default', 'Default profile'), ('work', 'Work');
    INSERT INTO app_state (id, active_profile_id) VALUES (1, 'work');
    INSERT INTO profile_accounts (profile_id, level, points) VALUES ('default', 34, 1), ('work', 40, 7);
    INSERT INTO souvenirs (id, name, completed, collected_at) VALUES
      ('sample_one', 'Sample One', 1, '2024-01-02T00:00:00Z'),
      ('retired_item', 'Retired Item', 1, '2024-01-03T00:00:00Z'),
      ('sample_two', 'Sample Two', 0, NULL);
    INSERT INTO heroes (id, name, unlocked) VALUES ('arc_warden', 'Arc Warden', 1), ('locked_hero', 'Locked', 0);
    INSERT INTO souvenir_preferences (profile_id, souvenir_id, wishlist) VALUES ('work', 'sample_one', 1);
    INSERT INTO account_point_transactions (id, profile_id, action_type, points_delta, balance_after, description, effect_type, effect_before, effect_after, reversed)
      VALUES (1, 'work', 'win', 5, 12, 'Win', 'none', '{}', '{}', 1),
             (2, 'work', 'reverse', -5, 7, 'Reverse', 'none', '{}', '{}', 0);
    UPDATE account_point_transactions SET reversal_of_id = 1 WHERE id = 2;
  `)
}

// Legacy data for user "beta": its own "work" profile id, which clashes with alpha's in the shared database.
function seedBetaAccount(db) {
  db.exec(`
    INSERT INTO profiles (id, name) VALUES ('default', 'Default profile'), ('work', 'Beta work');
    INSERT INTO app_state (id, active_profile_id) VALUES (1, 'default');
    INSERT INTO profile_accounts (profile_id, level, points) VALUES ('default', 34, 1), ('work', 50, 3);
    INSERT INTO souvenirs (id, name, completed, collected_at) VALUES ('sample_two', 'Sample Two', 1, '2024-02-01T00:00:00Z');
  `)
}

test('legacy registry and per-account databases migrate into the shared database', (context) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'souvenir-migrate-'))

  // Shared catalog: souvenirs and heroes the migration can match against. "retired_item" is intentionally absent.
  const database = createDatabase(path.join(dir, 'app.sqlite'))
  context.after(() => {
    database.close()
    rmSync(dir, { recursive: true, force: true })
  })
  database.raw.exec(`
    INSERT INTO souvenirs (id, name) VALUES ('sample_one', 'Sample One'), ('sample_two', 'Sample Two');
    INSERT INTO heroes (id, name) VALUES ('arc_warden', 'Arc Warden'), ('locked_hero', 'Locked');
  `)

  // Legacy registry: alpha (fallback to souvenirs.sqlite, as the first account), beta (per-account file), gamma (no data).
  writeFile(path.join(dir, 'users.sqlite'), LEGACY_REGISTRY_SCHEMA, (db) => {
    db.exec(`
      INSERT INTO users (id, google_sub, email, created_at, last_login_at) VALUES
        ('alpha', 'sub-alpha', 'alpha@example.com', '2024-01-01', '2024-01-01'),
        ('beta', 'sub-beta', 'beta@example.com', '2024-01-01', '2024-01-01'),
        ('gamma', 'sub-gamma', 'gamma@example.com', '2024-01-01', '2024-01-01');
      INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('hash-alpha', 'alpha', 4102444800);
    `)
  })
  writeFile(path.join(dir, 'souvenirs.sqlite'), LEGACY_ACCOUNT_SCHEMA, seedAlphaAccount)
  writeFile(path.join(dir, 'users', 'beta.sqlite'), LEGACY_ACCOUNT_SCHEMA, seedBetaAccount)

  const options = {
    database,
    dataDirectory: path.join(dir, 'v2'),
    usersDirectory: path.join(dir, 'users'),
    legacyUsersPath: path.join(dir, 'users.sqlite'),
    legacyDatabasePath: path.join(dir, 'souvenirs.sqlite'),
  }
  const report = migrateLegacyData(options)
  const raw = database.raw

  assert.deepEqual(report.users.map((user) => [user.id, user.status]), [
    ['alpha', 'migrated'],
    ['beta', 'migrated'],
    ['gamma', 'no legacy data'],
  ])
  assert.equal(report.sessions, 1)

  const profiles = raw.prepare('SELECT id FROM profiles WHERE user_id = ? ORDER BY id').pluck()
  assert.deepEqual(profiles.all('alpha'), ['default-alpha', 'work'])
  assert.deepEqual(profiles.all('beta'), ['default-beta', 'work-beta'])
  assert.equal(raw.prepare('SELECT COUNT(*) FROM profile_accounts WHERE profile_id = ?').pluck().get('work-beta'), 1)
  assert.equal(raw.prepare('SELECT points FROM profile_accounts WHERE profile_id = ?').pluck().get('work'), 7)

  assert.equal(raw.prepare('SELECT active_profile_id FROM user_state WHERE user_id = ?').pluck().get('alpha'), 'work')
  assert.equal(raw.prepare('SELECT active_profile_id FROM user_state WHERE user_id = ?').pluck().get('beta'), 'default-beta')

  const completed = raw.prepare('SELECT souvenir_id FROM user_souvenirs WHERE user_id = ? ORDER BY souvenir_id').pluck()
  assert.deepEqual(completed.all('alpha'), ['sample_one'], 'retired souvenirs are dropped; sample_two was not completed')
  assert.deepEqual(completed.all('beta'), ['sample_two'])
  assert.deepEqual(raw.prepare('SELECT hero_id FROM user_heroes WHERE user_id = ?').pluck().all('alpha'), ['arc_warden'])

  assert.equal(raw.prepare("SELECT wishlist FROM souvenir_preferences WHERE profile_id = 'work' AND souvenir_id = 'sample_one'").pluck().get(), 1)

  const transactions = raw.prepare('SELECT id, points_delta, reversal_of_id FROM account_point_transactions WHERE profile_id = ? ORDER BY id').all('work')
  assert.equal(transactions.length, 2)
  assert.equal(transactions[1].reversal_of_id, transactions[0].id, 'reversal link follows the new transaction id')

  assert.equal(raw.prepare('SELECT COUNT(*) FROM sessions WHERE user_id = ?').pluck().get('alpha'), 1)

  // Running again is a no-op: users who already have profiles are skipped.
  const before = raw.prepare('SELECT COUNT(*) FROM account_point_transactions').pluck().get()
  const rerun = migrateLegacyData(options)
  assert.deepEqual(rerun.users.map((user) => user.status), [
    'skipped: already has profiles',
    'skipped: already has profiles',
    'no legacy data',
  ])
  assert.equal(raw.prepare('SELECT COUNT(*) FROM account_point_transactions').pluck().get(), before)

  // The app's per-user view keeps working on the migrated data without creating extra profiles.
  database.forUser('alpha')
  assert.equal(raw.prepare('SELECT COUNT(*) FROM profiles WHERE user_id = ?').pluck().get('alpha'), 2)
})

test('legacy data moves onto an existing Google account and replaces its empty placeholder profile', (context) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'souvenir-migrate-google-'))
  const database = createDatabase(path.join(dir, 'app.sqlite'))
  context.after(() => {
    database.close()
    rmSync(dir, { recursive: true, force: true })
  })
  database.raw.exec(`
    INSERT INTO souvenirs (id, name) VALUES ('sample_one', 'Sample One');
    INSERT INTO users (id, google_sub, email, created_at, last_login_at) VALUES ('new-id', 'sub-owner', 'owner@example.com', '2024-01-01', '2024-01-01');
  `)
  database.forUser('new-id')

  writeFile(path.join(dir, 'users.sqlite'), LEGACY_REGISTRY_SCHEMA, (db) => {
    db.exec(`
      INSERT INTO users (id, google_sub, email, created_at, last_login_at) VALUES ('legacy-id', 'sub-owner', 'owner@example.com', '2024-01-01', '2024-01-01');
      INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('hash-owner', 'legacy-id', 4102444800);
    `)
  })
  writeFile(path.join(dir, 'users', 'legacy-id.sqlite'), LEGACY_ACCOUNT_SCHEMA, (db) => {
    db.exec(`
      INSERT INTO profiles (id, name) VALUES ('default', 'Default profile');
      INSERT INTO app_state (id, active_profile_id) VALUES (1, 'default');
      INSERT INTO profile_accounts (profile_id, level, points) VALUES ('default', 34, 1);
      INSERT INTO souvenirs (id, name, completed, collected_at) VALUES ('sample_one', 'Sample One', 1, '2024-01-02T00:00:00Z');
    `)
  })

  const report = migrateLegacyData({
    database,
    dataDirectory: path.join(dir, 'v2'),
    usersDirectory: path.join(dir, 'users'),
    legacyUsersPath: path.join(dir, 'users.sqlite'),
    legacyDatabasePath: path.join(dir, 'souvenirs.sqlite'),
  })
  const raw = database.raw

  assert.equal(report.users[0].userId, 'new-id')
  assert.equal(raw.prepare('SELECT COUNT(*) FROM users').pluck().get(), 1, 'no second user row is created')
  assert.deepEqual(raw.prepare('SELECT id FROM profiles WHERE user_id = ?').pluck().all('new-id'), ['default-new-id'])
  assert.deepEqual(raw.prepare('SELECT souvenir_id FROM user_souvenirs WHERE user_id = ?').pluck().all('new-id'), ['sample_one'])
  assert.equal(raw.prepare('SELECT COUNT(*) FROM sessions WHERE user_id = ?').pluck().get('new-id'), 1)
})
