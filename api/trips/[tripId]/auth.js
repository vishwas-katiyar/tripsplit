import { sql } from '@vercel/postgres';
import {
  ensureAuthTables,
  getTripSession,
  hashPin,
  issueTripSession,
  normalizePhone,
  revokeTripSessions,
  verifyPin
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

export default async function handler(req, res) {
  if (!process.env.POSTGRES_URL) {
    return res.status(500).json({ error: 'Database not configured.' });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  const tripId = String(req.query.tripId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!tripId) return res.status(400).json({ error: 'Invalid tripId' });

  try {
    await ensureAuthTables();
    await sql`
      CREATE TABLE IF NOT EXISTS trips (
        trip_id VARCHAR(64) PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;
    const body = parseBody(req.body);
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'Malformed JSON body' });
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
      const { rows } = await sql`
        SELECT pin_salt, pin_hash, failed_attempts, locked_until
        FROM trip_member_pins
        WHERE trip_id = ${tripId} AND phone = ${phone}
        LIMIT 1;
      `;
      if (rows.length === 0) {
        return res.status(409).json({ error: 'No PIN is set. Create a PIN to continue.' });
      }
      const pinRecord = rows[0];
      if (pinRecord.locked_until && new Date(pinRecord.locked_until).getTime() > Date.now()) {
        return res.status(429).json({ error: 'Too many incorrect PIN attempts. Try again in 15 minutes.' });
      }
      if (!await verifyPin(body.pin, pinRecord.pin_salt, pinRecord.pin_hash)) {
        const failures = Number(pinRecord.failed_attempts || 0) + 1;
        const lockedUntil = failures >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
        await sql`
          UPDATE trip_member_pins
          SET failed_attempts = ${lockedUntil ? 0 : failures},
              locked_until = ${lockedUntil},
              updated_at = NOW()
          WHERE trip_id = ${tripId} AND phone = ${phone};
        `;
        return res.status(lockedUntil ? 429 : 401).json({
          error: lockedUntil
            ? 'Too many incorrect PIN attempts. Try again in 15 minutes.'
            : 'Incorrect PIN.'
        });
      }
      await sql`
        UPDATE trip_member_pins
        SET failed_attempts = 0, locked_until = NULL, updated_at = NOW()
        WHERE trip_id = ${tripId} AND phone = ${phone};
      `;
      const sessionToken = await issueTripSession(tripId, phone);
      return res.status(200).json({ ok: true, sessionToken });
    }

    return res.status(400).json({ error: 'Unknown authentication action.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
