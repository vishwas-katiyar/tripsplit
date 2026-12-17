// Single place that knows how to talk to Postgres.
//  - Production: @vercel/postgres (Vercel Postgres / Neon).
//  - Local dev (LOCAL_DB=1, see dev/server.mjs): an embedded in-process Postgres (PGlite),
//    so the real API handlers can be exercised without any cloud account.

if (!process.env.POSTGRES_URL && process.env.DATABASE_URL) {
  process.env.POSTGRES_URL = process.env.DATABASE_URL;
}

export const isLocalDb = process.env.LOCAL_DB === '1';

// The local database is loaded from a path that dev/server.mjs puts in the environment, on purpose:
// a literal import('../../dev/localSql.js') would be traced by Vercel and ship the 27 MB embedded
// Postgres inside every deployed function.
async function loadSql() {
  if (!isLocalDb) return (await import('@vercel/postgres')).sql;
  const localModule = process.env.LOCAL_SQL_MODULE;
  if (!localModule) throw new Error('LOCAL_DB=1 is only supported through `npm run dev:local` (dev/server.mjs).');
  return (await import(localModule)).sql;
}

export const sql = await loadSql();

export function dbConfigured() {
  return isLocalDb || Boolean(process.env.POSTGRES_URL);
}

let schemaReady = null;

// Creates every table once per serverless instance instead of on every request.
export function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS trips (
          trip_id VARCHAR(64) PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS trip_member_pins (
          trip_id VARCHAR(64) NOT NULL,
          phone VARCHAR(10) NOT NULL,
          pin_salt VARCHAR(64) NOT NULL,
          pin_hash VARCHAR(128) NOT NULL,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (trip_id, phone)
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS trip_auth_sessions (
          token_hash CHAR(64) PRIMARY KEY,
          trip_id VARCHAR(64) NOT NULL,
          phone VARCHAR(10) NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;
      // Member expense requests live in their own table so a member submitting one can never be
      // lost to (or lose) the admin saving the trip document at the same moment.
      await sql`
        CREATE TABLE IF NOT EXISTS trip_requests (
          id VARCHAR(32) PRIMARY KEY,
          trip_id VARCHAR(64) NOT NULL,
          phone VARCHAR(10) NOT NULL,
          payload JSONB NOT NULL,
          status VARCHAR(12) NOT NULL DEFAULT 'pending',
          note TEXT,
          expense_id VARCHAR(64),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          decided_at TIMESTAMPTZ
        );
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_trip_requests_trip ON trip_requests (trip_id, created_at DESC);`;
      // One shareable invite link per trip. Anyone holding the token can join as a traveler until it is
      // reset by the admin or expires.
      await sql`
        CREATE TABLE IF NOT EXISTS trip_invites (
          trip_id VARCHAR(64) PRIMARY KEY,
          token VARCHAR(64) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL
        );
      `;
    })().catch((err) => {
      schemaReady = null; // retry on the next request
      throw err;
    });
  }
  return schemaReady;
}
