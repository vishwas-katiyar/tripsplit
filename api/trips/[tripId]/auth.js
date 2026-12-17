import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sql, ensureSchema, dbConfigured } from '../../_lib/db.js';
import {
  getTripSession,
  hashPin,
  issueTripSession,
  normalizePhone,
  revokeOtherSessions,
  revokeSessionToken,
  revokeTripSessions,
  verifyPin,
  weakPinReason
} from '../../_lib/tripAuth.js';

function parseBody(body) {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

async function getTrip(tripId) {
  const { rows } = await sql`
    SELECT data FROM trips WHERE trip_id = ${tripId} LIMIT 1;
  `;
  return rows[0] ? rows[0].data || {} : null;
}

function isInvited(trip, phone) {
  return (Array.isArray(trip.travelers) ? trip.travelers : [])
    .some(traveler => normalizePhone(traveler.phone) === phone);
}

function validPin(pin) {
  return typeof pin === 'string' && /^\d{6}$/.test(pin);
}

const MAX_TRAVELERS = 60;
const INVALID_INVITE = 'This invite link is no longer valid. Ask the organiser for a new one.';

// True when `token` is the trip's current, unexpired invite token.
async function inviteIsValid(tripId, token) {
  if (typeof token !== 'string' || token.length < 10 || token.length > 64) return false;
  const { rows } = await sql`
    SELECT token FROM trip_invites WHERE trip_id = ${tripId} AND expires_at > NOW() LIMIT 1;
  `;
  if (!rows[0]) return false;
  const a = Buffer.from(rows[0].token);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

const LOCKED_MESSAGE = 'Too many incorrect PIN attempts. Try again in 15 minutes.';

// What to send back when checkPin said no. A wrong guess also says how many tries are left before the lock.
function pinFailure(res, check) {
  return res.status(check.status).json({
    error: check.error,
    ...(check.attemptsLeft !== undefined ? { code: 'bad_pin', attemptsLeft: check.attemptsLeft } : {})
  });
}

// Checks a PIN against the stored hash and applies the shared lock-out rule (5 misses = 15 minutes).
// Returns { ok: true } or { status, error } ready to send.
async function checkPin(tripId, phone, pin) {
  const { rows } = await sql`
    SELECT pin_salt, pin_hash, failed_attempts, locked_until
    FROM trip_member_pins
    WHERE trip_id = ${tripId} AND phone = ${phone}
    LIMIT 1;
  `;
  if (rows.length === 0) return { status: 409, error: 'No PIN is set. Create a PIN to continue.' };
  const pinRecord = rows[0];
  if (pinRecord.locked_until && new Date(pinRecord.locked_until).getTime() > Date.now()) {
    return { status: 429, error: LOCKED_MESSAGE };
  }
  if (!await verifyPin(pin, pinRecord.pin_salt, pinRecord.pin_hash)) {
    const failures = Number(pinRecord.failed_attempts || 0) + 1;
    const lockedUntil = failures >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
    await sql`
      UPDATE trip_member_pins
      SET failed_attempts = ${lockedUntil ? 0 : failures},
          locked_until = ${lockedUntil},
          updated_at = NOW()
      WHERE trip_id = ${tripId} AND phone = ${phone};
    `;
    return lockedUntil
      ? { status: 429, error: LOCKED_MESSAGE }
      : { status: 401, error: 'Incorrect PIN.', attemptsLeft: 5 - failures };
  }
  await sql`
    UPDATE trip_member_pins
    SET failed_attempts = 0, locked_until = NULL, updated_at = NOW()
    WHERE trip_id = ${tripId} AND phone = ${phone};
  `;
  return { ok: true };
}

export default async function handler(req, res) {
  if (!dbConfigured()) {
    return res.status(500).json({ error: 'Database not configured.' });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  const tripId = String(req.query.tripId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!tripId) return res.status(400).json({ error: 'Invalid tripId' });

  try {
    await ensureSchema();
    const body = parseBody(req.body);
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'Malformed JSON body' });
    }

    if (body.action === 'logout') {
      await revokeSessionToken(req.headers['x-actor-session'], tripId);
      return res.status(200).json({ ok: true });
    }

    // ---- invite link (admin) ----
    if (body.action === 'invite' || body.action === 'revoke_invite') {
      const session = await getTripSession(req.headers['x-actor-session'], tripId);
      if (!session) return res.status(401).json({ error: 'Sign in with your PIN to continue.' });
      const trip = await getTrip(tripId);
      if (!trip) return res.status(404).json({ error: 'Trip not found' });
      if (normalizePhone(trip.adminPhone) !== session.phone) {
        return res.status(403).json({ error: 'Only the trip admin can create invite links.' });
      }
      if (body.action === 'revoke_invite') {
        await sql`DELETE FROM trip_invites WHERE trip_id = ${tripId};`;
      }
      let { rows } = await sql`
        SELECT token, expires_at FROM trip_invites WHERE trip_id = ${tripId} AND expires_at > NOW() LIMIT 1;
      `;
      if (!rows[0]) {
        const token = randomBytes(18).toString('base64url');
        const created = await sql`
          INSERT INTO trip_invites (trip_id, token, expires_at)
          VALUES (${tripId}, ${token}, NOW() + INTERVAL '30 days')
          ON CONFLICT (trip_id)
          DO UPDATE SET token = EXCLUDED.token, created_at = NOW(), expires_at = EXCLUDED.expires_at
          RETURNING token, expires_at;
        `;
        rows = created.rows;
      }
      return res.status(200).json({ ok: true, token: rows[0].token, expiresAt: rows[0].expires_at });
    }

    // ---- what a link points at (public; needs the token) ----
    if (body.action === 'join_info') {
      const trip = await getTrip(tripId);
      if (!trip || !await inviteIsValid(tripId, body.token)) {
        return res.status(403).json({ error: INVALID_INVITE });
      }
      const adminName = ((trip.travelers || []).find(t => normalizePhone(t && t.phone) === normalizePhone(trip.adminPhone)) || {}).name || '';
      return res.status(200).json({
        ok: true,
        tripName: String(trip.tripName || 'Group trip').slice(0, 80),
        adminName: String(adminName).slice(0, 60),
        travelerCount: Array.isArray(trip.travelers) ? trip.travelers.length : 0
      });
    }

    // ---- self-onboarding: name + number + a new PIN, authorised by the link ----
    if (body.action === 'join') {
      const trip = await getTrip(tripId);
      if (!trip || !await inviteIsValid(tripId, body.token)) {
        return res.status(403).json({ error: INVALID_INVITE });
      }
      const name = String(body.name || '').trim().slice(0, 60);
      const joinPhone = normalizePhone(body.phone);
      if (!name) return res.status(400).json({ error: 'Enter your name.' });
      if (joinPhone.length < 7) return res.status(400).json({ error: 'Enter a valid mobile number.' });
      if (!validPin(body.pin)) return res.status(400).json({ error: 'Choose a six-digit PIN.' });
      const weakJoin = weakPinReason(body.pin, joinPhone);
      if (weakJoin) return res.status(400).json({ error: weakJoin, code: 'weak_pin' });

      const known = isInvited(trip, joinPhone);
      if (!known && (trip.travelers || []).length >= MAX_TRAVELERS) {
        return res.status(409).json({ error: 'This trip is full.' });
      }
      const { salt, hash } = await hashPin(body.pin);
      let pinSaved;
      if (known) {
        // Already on the roster: they may only claim the number if nobody has set a PIN for it yet.
        pinSaved = await sql`
          INSERT INTO trip_member_pins (trip_id, phone, pin_salt, pin_hash)
          VALUES (${tripId}, ${joinPhone}, ${salt}, ${hash})
          ON CONFLICT (trip_id, phone) DO NOTHING
          RETURNING phone;
        `;
        if (pinSaved.rows.length === 0) {
          return res.status(409).json({ error: 'This number already has an account. Sign in with your PIN instead.', code: 'exists' });
        }
      } else {
        // A number that left the trip earlier may have an old PIN row; joining again replaces it.
        await sql`
          INSERT INTO trip_member_pins (trip_id, phone, pin_salt, pin_hash)
          VALUES (${tripId}, ${joinPhone}, ${salt}, ${hash})
          ON CONFLICT (trip_id, phone)
          DO UPDATE SET pin_salt = EXCLUDED.pin_salt, pin_hash = EXCLUDED.pin_hash,
                        failed_attempts = 0, locked_until = NULL, updated_at = NOW();
        `;
        const now = new Date().toISOString();
        const traveler = {
          id: 't_' + randomBytes(5).toString('hex'),
          name,
          phone: joinPhone,
          upiId: '',
          selfJoined: true,
          joinedAt: now
        };
        const entry = {
          id: 'a_' + randomBytes(4).toString('hex'),
          timestamp: now,
          actor: name,
          action: 'Joined by link',
          detail: `${name} joined the trip`
        };
        const updated = await sql`
          UPDATE trips
          SET data = jsonb_set(
                jsonb_set(data, '{travelers}', COALESCE(data->'travelers', '[]'::jsonb) || ${JSON.stringify([traveler])}::jsonb),
                '{activityLog}', ${JSON.stringify([entry])}::jsonb || COALESCE(data->'activityLog', '[]'::jsonb)
              ),
              updated_at = NOW()
          WHERE trip_id = ${tripId}
          RETURNING trip_id;
        `;
        if (updated.rows.length === 0) return res.status(404).json({ error: 'Trip not found' });
      }
      const sessionToken = await issueTripSession(tripId, joinPhone);
      return res.status(200).json({ ok: true, sessionToken, joined: !known });
    }

    if (body.action === 'change_pin') {
      const token = req.headers['x-actor-session'];
      const session = await getTripSession(token, tripId);
      if (!session) return res.status(401).json({ error: 'Sign in with your PIN to continue.' });
      const trip = await getTrip(tripId);
      if (!trip) return res.status(404).json({ error: 'Trip not found' });
      if (!isInvited(trip, session.phone)) {
        return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
      }
      if (!validPin(body.currentPin)) return res.status(400).json({ error: 'Enter your current six-digit PIN.' });
      if (!validPin(body.newPin)) return res.status(400).json({ error: 'Choose a new six-digit PIN.' });
      if (body.currentPin === body.newPin) {
        return res.status(400).json({ error: 'Your new PIN must be different from the current one.' });
      }
      // Same lock-out as sign-in, so this form can't be used to guess someone's PIN from a stolen session.
      const weakNew = weakPinReason(body.newPin, session.phone);
      if (weakNew) return res.status(400).json({ error: weakNew, code: 'weak_pin' });
      const check = await checkPin(tripId, session.phone, body.currentPin);
      if (!check.ok) return pinFailure(res, check);
      const { salt, hash } = await hashPin(body.newPin);
      await sql`
        UPDATE trip_member_pins
        SET pin_salt = ${salt}, pin_hash = ${hash}, failed_attempts = 0, locked_until = NULL, updated_at = NOW()
        WHERE trip_id = ${tripId} AND phone = ${session.phone};
      `;
      // A changed PIN should sign out every other device (e.g. a lost phone), but not this one.
      await revokeOtherSessions(tripId, session.phone, token);
      return res.status(200).json({ ok: true });
    }

    if (body.action === 'reset_pin') {
      const session = await getTripSession(req.headers['x-actor-session'], tripId);
      if (!session) return res.status(401).json({ error: 'Sign in with your PIN to continue.' });

      const trip = await getTrip(tripId);
      if (!trip) return res.status(404).json({ error: 'Trip not found' });
      if (normalizePhone(trip.adminPhone) !== session.phone) {
        return res.status(403).json({ error: 'Only the trip admin can reset PINs.' });
      }

      const targetPhone = normalizePhone(body.phone);
      if (!targetPhone || !isInvited(trip, targetPhone)) {
        return res.status(404).json({ error: 'Traveler not found in this trip.' });
      }
      await sql`
        DELETE FROM trip_member_pins
        WHERE trip_id = ${tripId} AND phone = ${targetPhone};
      `;
      await revokeTripSessions(tripId, targetPhone);
      return res.status(200).json({ ok: true, phone: targetPhone });
    }

    const phone = normalizePhone(body.phone);
    if (phone.length < 7) return res.status(400).json({ error: 'Enter a valid mobile number.' });

    const trip = await getTrip(tripId);
    if (!trip) return res.status(404).json({ error: 'Trip not found' });
    if (!isInvited(trip, phone)) {
      return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
    }

    if (body.action === 'status') {
      const { rows } = await sql`
        SELECT phone FROM trip_member_pins
        WHERE trip_id = ${tripId} AND phone = ${phone}
        LIMIT 1;
      `;
      return res.status(200).json({ requiresPin: rows.length === 0 });
    }

    if (body.action === 'setup') {
      if (!validPin(body.pin)) {
        return res.status(400).json({ error: 'Choose a six-digit PIN.' });
      }
      const weakSetup = weakPinReason(body.pin, phone);
      if (weakSetup) return res.status(400).json({ error: weakSetup, code: 'weak_pin' });
      const { salt, hash } = await hashPin(body.pin);
      const { rows } = await sql`
        INSERT INTO trip_member_pins (trip_id, phone, pin_salt, pin_hash)
        VALUES (${tripId}, ${phone}, ${salt}, ${hash})
        ON CONFLICT (trip_id, phone) DO NOTHING
        RETURNING phone;
      `;
      if (rows.length === 0) {
        return res.status(409).json({ error: 'A PIN already exists. Enter it to sign in.' });
      }
      const sessionToken = await issueTripSession(tripId, phone);
      return res.status(200).json({ ok: true, sessionToken });
    }

    if (body.action === 'login') {
      if (!validPin(body.pin)) return res.status(400).json({ error: 'Enter your six-digit PIN.' });
      const check = await checkPin(tripId, phone, body.pin);
      if (!check.ok) return pinFailure(res, check);
      const sessionToken = await issueTripSession(tripId, phone);
      return res.status(200).json({ ok: true, sessionToken });
    }

    return res.status(400).json({ error: 'Unknown authentication action.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
