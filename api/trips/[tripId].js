import { sql } from '@vercel/postgres';

if (!process.env.POSTGRES_URL && process.env.DATABASE_URL) {
  process.env.POSTGRES_URL = process.env.DATABASE_URL;
}

function normalizePhone(phone) {
  return String(phone || '').replace(/[^\d+]/g, '').slice(-10);
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isAppendOnly(previous, next) {
  const before = Array.isArray(previous) ? previous : [];
  if (!Array.isArray(next) || next.length < before.length) return false;
  const remaining = new Map();
  for (const item of next) {
    const key = JSON.stringify(item);
    remaining.set(key, (remaining.get(key) || 0) + 1);
  }
  for (const item of before) {
    const key = JSON.stringify(item);
    const count = remaining.get(key) || 0;
    if (count === 0) return false;
    if (count === 1) remaining.delete(key);
    else remaining.set(key, count - 1);
  }
  return true;
}

function isMemberUpdateAllowed(previous, next) {
  const appendOnlyFields = ['expenses', 'poolDeposits', 'settlements', 'activityLog'];
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);

  for (const key of keys) {
    if (appendOnlyFields.includes(key)) {
      if (!isAppendOnly(previous[key], next[key])) return false;
    } else if (!sameJson(previous[key], next[key])) {
      return false;
    }
  }
  return true;
}

async function ensureTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS trips (
      trip_id VARCHAR(64) PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
}

export default async function handler(req, res) {
  if (!process.env.POSTGRES_URL) {
    return res.status(500).json({
      error: 'Database not configured. Link a Postgres database in Vercel Storage.'
    });
  }

  const { tripId } = req.query;
  const cleanId = String(tripId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

  if (!cleanId) {
    return res.status(400).json({ error: 'Invalid tripId' });
  }

  const actorPhone = normalizePhone(req.headers['x-actor-phone']);

  try {
    await ensureTable();

    if (req.method === 'GET') {
      const { rows } = await sql`
        SELECT trip_id, data, updated_at
        FROM trips
        WHERE trip_id = ${cleanId}
        LIMIT 1;
      `;
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Trip not found' });
      }
      const data = rows[0].data || {};
      const invited = (Array.isArray(data.travelers) ? data.travelers : [])
        .some(traveler => normalizePhone(traveler.phone) === actorPhone);
      if (!actorPhone || !invited) {
        return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
      }
      return res.status(200).json({
        tripId: rows[0].trip_id,
        data,
        updatedAt: rows[0].updated_at
      });
    }

    if (req.method === 'PUT' || req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          return res.status(400).json({ error: 'Malformed JSON body' });
        }
      }
      if (!body || !body.data || typeof body.data !== 'object') {
        return res.status(400).json({ error: 'Missing trip data payload' });
      }

      const existingRes = await sql`
        SELECT data FROM trips WHERE trip_id = ${cleanId} LIMIT 1;
      `;
      const next = body.data;
      if (!actorPhone) {
        return res.status(403).json({ error: 'Enter an invited mobile number to update this trip.' });
      }

      if (existingRes.rows.length === 0) {
        const isInitialAdmin = normalizePhone(next.adminPhone) === actorPhone &&
          (Array.isArray(next.travelers) ? next.travelers : [])
            .some(traveler => normalizePhone(traveler.phone) === actorPhone);
        if (!isInitialAdmin) {
          return res.status(403).json({ error: 'Only the trip admin can create this trip.' });
        }
      } else {
        const previous = existingRes.rows[0].data || {};
        const adminPhone = normalizePhone(previous.adminPhone);
        const isAdmin = Boolean(adminPhone && actorPhone === adminPhone);
        const isInvited = (Array.isArray(previous.travelers) ? previous.travelers : [])
          .some(traveler => normalizePhone(traveler.phone) === actorPhone);

        if (!isAdmin && !isInvited) {
          return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
        }
        if (!adminPhone) {
          return res.status(403).json({ error: 'This trip has no configured admin.' });
        }
        const adminStillInvited = (Array.isArray(next.travelers) ? next.travelers : [])
          .some(traveler => normalizePhone(traveler.phone) === adminPhone);
        if (normalizePhone(next.adminPhone) !== adminPhone || !adminStillInvited) {
          return res.status(403).json({ error: 'The trip admin identity cannot be changed or removed.' });
        }
        if (!isAdmin && !isMemberUpdateAllowed(previous, next)) {
          return res.status(403).json({
            error: 'Only the trip admin can edit or delete existing records or trip settings.'
          });
        }
      }

      const payload = JSON.stringify(body.data);
      const { rows } = await sql`
        INSERT INTO trips (trip_id, data, updated_at)
        VALUES (${cleanId}, ${payload}::jsonb, NOW())
        ON CONFLICT (trip_id)
        DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
        RETURNING updated_at;
      `;
      return res.status(200).json({
        ok: true,
        tripId: cleanId,
        updatedAt: rows[0].updated_at
      });
    }

    if (req.method === 'DELETE') {
      const existingRes = await sql`
        SELECT data FROM trips WHERE trip_id = ${cleanId} LIMIT 1;
      `;
      if (existingRes.rows.length > 0) {
        const adminPhone = normalizePhone((existingRes.rows[0].data || {}).adminPhone);
        if (!adminPhone || !actorPhone || actorPhone !== adminPhone) {
          return res.status(403).json({ error: 'Only the trip admin can delete or reset this trip.' });
        }
      }
      await sql`DELETE FROM trips WHERE trip_id = ${cleanId};`;
      return res.status(200).json({ ok: true, deleted: cleanId });
    }

    res.setHeader('Allow', ['GET', 'PUT', 'POST', 'DELETE']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
