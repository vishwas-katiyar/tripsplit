import { sql } from '@vercel/postgres';

if (!process.env.POSTGRES_URL && process.env.DATABASE_URL) {
  process.env.POSTGRES_URL = process.env.DATABASE_URL;
}

function normalizePhone(phone) {
  return String(phone || '').replace(/[^\d+]/g, '').slice(-10);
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
      return res.status(200).json({
        tripId: rows[0].trip_id,
        data: rows[0].data,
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

      // Enforce Admin-Only Delete Protection against existing stored trip
      const existingRes = await sql`
        SELECT data FROM trips WHERE trip_id = ${cleanId} LIMIT 1;
      `;
      if (existingRes.rows.length > 0) {
        const prev = existingRes.rows[0].data || {};
        const next = body.data;
        const adminPhone = normalizePhone(prev.adminPhone);
        const isAdmin = !adminPhone || (actorPhone && actorPhone === adminPhone);

        const deletedExpense = Array.isArray(prev.expenses) && Array.isArray(next.expenses) && next.expenses.length < prev.expenses.length;
        const deletedPool = Array.isArray(prev.poolDeposits) && Array.isArray(next.poolDeposits) && next.poolDeposits.length < prev.poolDeposits.length;
        const deletedSettle = Array.isArray(prev.settlements) && Array.isArray(next.settlements) && next.settlements.length < prev.settlements.length;
        const deletedTraveler = Array.isArray(prev.travelers) && Array.isArray(next.travelers) && next.travelers.length < prev.travelers.length;

        const toggledSharedPool = Boolean(next.sharedPoolEnabled ?? true) !== Boolean(prev.sharedPoolEnabled ?? true);

        if (!isAdmin && (deletedExpense || deletedPool || deletedSettle || deletedTraveler || toggledSharedPool)) {
          return res.status(403).json({
            error: toggledSharedPool
              ? 'Only the trip admin can enable or disable the Shared Pool.'
              : 'Only the trip admin can delete expenses, settlements, pool deposits, or travelers.'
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
        if (adminPhone && actorPhone !== adminPhone) {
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
