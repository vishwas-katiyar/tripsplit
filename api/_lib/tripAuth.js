import { sql } from '@vercel/postgres';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

if (!process.env.POSTGRES_URL && process.env.DATABASE_URL) {
  process.env.POSTGRES_URL = process.env.DATABASE_URL;
}

const scrypt = promisify(scryptCallback);

export function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

export async function ensureAuthTables() {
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
}

export async function hashPin(pin, salt = randomBytes(16).toString('hex')) {
  const hash = await scrypt(pin, salt, 64);
  return { salt, hash: Buffer.from(hash).toString('hex') };
}

export async function verifyPin(pin, salt, expectedHash) {
  const result = await hashPin(pin, salt);
  const actual = Buffer.from(result.hash, 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export async function issueTripSession(tripId, phone) {
  const token = randomBytes(32).toString('base64url');
  await sql`
    INSERT INTO trip_auth_sessions (token_hash, trip_id, phone, expires_at)
    VALUES (${hashSessionToken(token)}, ${tripId}, ${phone}, NOW() + INTERVAL '30 days');
  `;
  return token;
}

export async function getTripSession(token, tripId) {
  if (!token || typeof token !== 'string') return null;
  const { rows } = await sql`
    SELECT phone
    FROM trip_auth_sessions
    WHERE token_hash = ${hashSessionToken(token)}
      AND trip_id = ${tripId}
      AND expires_at > NOW()
    LIMIT 1;
  `;
  return rows[0] ? { tripId, phone: normalizePhone(rows[0].phone) } : null;
}

export async function revokeTripSessions(tripId, phone) {
  await sql`
    DELETE FROM trip_auth_sessions
    WHERE trip_id = ${tripId} AND phone = ${normalizePhone(phone)};
  `;
}

export async function revokeAllTripSessions(tripId) {
  await sql`
    DELETE FROM trip_auth_sessions
    WHERE trip_id = ${tripId};
  `;
}
