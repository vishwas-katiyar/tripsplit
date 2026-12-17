import { sql, ensureSchema } from './db.js';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

export function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

// A light guard against the PINs people try first. It is not a strong defence on its own (the real ones are the
// invited-number requirement and the 5-attempts-then-15-minutes lock-out): it stops the obvious picks, which a
// throttled guesser would try before anything else.
export const WEAK_PIN_MESSAGE = 'That PIN is too easy to guess. Avoid repeats like 111111, runs like 123456 and your own number.';
const POPULAR_PINS = new Set([
  '123321', '789456', '159753', '147258', '258369', '147369', '741852', '852963', '963852', '741963',
  '135790', '246810', '112211', '100000', '200000', '520131', '520520', '000123', '123000', '111000'
]);
export function weakPinReason(pin, phone = '') {
  const p = String(pin);
  if (!/^\d{6}$/.test(p)) return '';
  const d = [...p].map(Number);
  const steps = d.slice(1).map((x, i) => (x - d[i] + 10) % 10);
  const sameDigit = d.every(x => x === d[0]);
  const run = steps.every(x => x === 1) || steps.every(x => x === 9); // 123456, 890123, 654321, 109876
  const repeatsBlock = (n) => p === p.slice(0, n).repeat(6 / n); // 121212, 123123
  const pairs = d[0] === d[1] && d[2] === d[3] && d[4] === d[5]; // 112233
  const triples = d[0] === d[1] && d[1] === d[2] && d[3] === d[4] && d[4] === d[5]; // 111222
  const own = normalizePhone(phone);
  const ownNumber = own.length >= 6 && (own.slice(-6) === p || own.slice(0, 6) === p);
  return (sameDigit || run || repeatsBlock(2) || repeatsBlock(3) || pairs || triples || POPULAR_PINS.has(p) || ownNumber)
    ? WEAK_PIN_MESSAGE : '';
}

// Kept for backwards compatibility with callers; schema creation is cached per instance.
export async function ensureAuthTables() {
  await ensureSchema();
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
  // Opportunistic cleanup so expired sessions do not pile up forever.
  await sql`DELETE FROM trip_auth_sessions WHERE expires_at < NOW();`;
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

export async function revokeSessionToken(token, tripId) {
  if (!token || typeof token !== 'string') return;
  await sql`
    DELETE FROM trip_auth_sessions
    WHERE token_hash = ${hashSessionToken(token)} AND trip_id = ${tripId};
  `;
}

// Ends every session of this traveler except the one making the request (used after a PIN change).
export async function revokeOtherSessions(tripId, phone, keepToken) {
  await sql`
    DELETE FROM trip_auth_sessions
    WHERE trip_id = ${tripId} AND phone = ${normalizePhone(phone)}
      AND token_hash <> ${hashSessionToken(String(keepToken || ''))};
  `;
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

export async function deleteTripAuthData(tripId) {
  await sql`DELETE FROM trip_auth_sessions WHERE trip_id = ${tripId};`;
  await sql`DELETE FROM trip_member_pins WHERE trip_id = ${tripId};`;
  await sql`DELETE FROM trip_requests WHERE trip_id = ${tripId};`;
  await sql`DELETE FROM trip_invites WHERE trip_id = ${tripId};`;
}

// Structural sanity check for a trip document before it is stored.
// Returns an error string, or '' when the payload is acceptable.
export function validateTripData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'Trip data must be an object.';
  if (!Array.isArray(data.travelers) || data.travelers.length === 0) return 'A trip needs at least one traveler.';
  if (data.travelers.length > 60) return 'Too many travelers (max 60).';
  for (const key of ['expenses', 'poolDeposits', 'settlements', 'trash']) {
    if (data[key] !== undefined && !Array.isArray(data[key])) return `"${key}" must be a list.`;
  }
  if ((data.expenses || []).length > 5000) return 'Too many expenses (max 5000).';
  return '';
}
