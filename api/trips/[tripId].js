import { sql, ensureSchema, dbConfigured } from '../_lib/db.js';
import { listRequests } from '../_lib/requests.js';
import { cleanTrash } from '../_lib/expenses.js';
import {
  deleteTripAuthData,
  getTripSession,
  normalizePhone,
  validateTripData
} from '../_lib/tripAuth.js';

const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // Vercel rejects bodies above ~4.5 MB anyway.

function includesPhone(data, phone) {
  return (Array.isArray(data.travelers) ? data.travelers : [])
    .some(traveler => normalizePhone(traveler && traveler.phone) === phone);
}

export default async function handler(req, res) {
  if (!dbConfigured()) {
    return res.status(500).json({
      error: 'Database not configured. Link a Postgres database in Vercel Storage.'
    });
  }

  const { tripId } = req.query;
  const cleanId = String(tripId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

  if (!cleanId) {
    return res.status(400).json({ error: 'Invalid tripId' });
  }

  const initialActorPhone = normalizePhone(req.headers['x-actor-phone']);

  try {
    await ensureSchema();
    const session = await getTripSession(req.headers['x-actor-session'], cleanId);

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
      if (!session) {
        return res.status(401).json({ error: 'Sign in with your PIN to view this trip.' });
      }
      const data = rows[0].data || {};
      if (!includesPhone(data, session.phone)) {
        return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
      }
      const isAdmin = normalizePhone(data.adminPhone) === session.phone;
      if (!isAdmin) delete data.trash; // "Recently deleted" is the admin's safety net, not shared with members
      const requests = await listRequests(cleanId, session.phone, isAdmin, data);
      return res.status(200).json({
        tripId: rows[0].trip_id,
        data,
        updatedAt: rows[0].updated_at,
        requests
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

      const next = body.data;
      const invalid = validateTripData(next);
      if (invalid) {
        return res.status(400).json({ error: invalid });
      }
      // "Recently deleted": keep it tidy (7 days, 50 items, no receipt images) whatever the client sent.
      next.trash = cleanTrash(next.trash);
      let payload = JSON.stringify(next);
      if (Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) {
        return res.status(413).json({ error: 'Trip data is too large. Remove some receipt images and try again.' });
      }

      const existingRes = await sql`
        SELECT data FROM trips WHERE trip_id = ${cleanId} LIMIT 1;
      `;

      if (existingRes.rows.length === 0) {
        const isInitialAdmin = initialActorPhone &&
          normalizePhone(next.adminPhone) === initialActorPhone &&
          includesPhone(next, initialActorPhone);
        if (!isInitialAdmin) {
          return res.status(403).json({ error: 'Only the trip admin can create this trip.' });
        }
      } else {
        if (!session) {
          return res.status(401).json({ error: 'Sign in with your PIN to make changes.' });
        }
        const previous = existingRes.rows[0].data || {};
        const adminPhone = normalizePhone(previous.adminPhone);
        const isAdmin = Boolean(adminPhone && session.phone === adminPhone);

        if (!isAdmin && !includesPhone(previous, session.phone)) {
          return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
        }
        if (!adminPhone) {
          return res.status(403).json({ error: 'This trip has no configured admin.' });
        }
        if (normalizePhone(next.adminPhone) !== adminPhone || !includesPhone(next, adminPhone)) {
          return res.status(403).json({ error: 'The trip admin identity cannot be changed or removed.' });
        }
        if (!isAdmin) {
          return res.status(403).json({
            error: 'Members have view-only access. Only the trip admin can make changes.'
          });
        }
        // People who joined through the invite link after the admin last synced must survive this save.
        // Removing one on purpose is still honoured: that save is based on data that already included them.
        const base = Date.parse(req.headers['x-base-updated-at'] || '');
        const baseMs = Number.isFinite(base) ? base : 0;
        const keptIds = new Set((next.travelers || []).map(t => t && t.id));
        const joinedSince = (previous.travelers || []).filter(t =>
          t && t.selfJoined && t.joinedAt && Date.parse(t.joinedAt) > baseMs && !keptIds.has(t.id));
        if (joinedSince.length) {
          next.travelers = [...next.travelers, ...joinedSince];
          payload = JSON.stringify(next);
        }
        const keptExpenseIds = new Set((Array.isArray(next.expenses) ? next.expenses : []).map(e => e && e.id));
        const leadAdded = (previous.expenses || []).filter(e =>
          e && e.addedByPhone && e.addedAt && Date.parse(e.addedAt) > baseMs && !keptExpenseIds.has(e.id));
        if (leadAdded.length) {
          next.expenses = [...leadAdded, ...(Array.isArray(next.expenses) ? next.expenses : [])];
          payload = JSON.stringify(next);
        }
        // Deletes done on the server (admin through the endpoint, or an approved lead delete request) since this
        // save's base must stick: the stale document still lists those expenses, so take them out again and keep
        // their trash entries. Entries the admin's own app wrote carry no phone, so a restore is never undone.
        const nextTrashIds = new Set(next.trash.map(t => t.expense.id));
        const serverDeleted = cleanTrash(previous.trash).filter(t =>
          t.deletedByPhone && Date.parse(t.deletedAt) > baseMs && !nextTrashIds.has(t.expense.id));
        if (serverDeleted.length) {
          const doomed = new Set(serverDeleted.map(t => t.expense.id));
          next.expenses = (Array.isArray(next.expenses) ? next.expenses : []).filter(e => !(e && doomed.has(e.id)));
          next.trash = cleanTrash([...serverDeleted, ...next.trash]);
        }
        payload = JSON.stringify(next);
      }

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
        if (!adminPhone || !session || session.phone !== adminPhone) {
          return res.status(403).json({ error: 'Only the trip admin can delete or reset this trip.' });
        }
      }
      await sql`DELETE FROM trips WHERE trip_id = ${cleanId};`;
      await deleteTripAuthData(cleanId);
      return res.status(200).json({ ok: true, deleted: cleanId });
    }

    res.setHeader('Allow', ['GET', 'PUT', 'POST', 'DELETE']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
