import { randomBytes } from 'node:crypto';
import { sql, ensureSchema, dbConfigured } from '../../_lib/db.js';
import { getTripSession, normalizePhone } from '../../_lib/tripAuth.js';
import { findTraveler, mayAddExpenses, validateDirectExpense, removeExpense } from '../../_lib/expenses.js';

const MAX_EXPENSES = 5000;

function parseBody(body) {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

// Writes straight into the trip document without replacing it, so it can never clobber the admin's own saves.
export default async function handler(req, res) {
  if (!dbConfigured()) return res.status(500).json({ error: 'Database not configured.' });
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }
  const tripId = String(req.query.tripId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!tripId) return res.status(400).json({ error: 'Invalid tripId' });

  try {
    await ensureSchema();
    const body = parseBody(req.body);
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Malformed JSON body' });

    const session = await getTripSession(req.headers['x-actor-session'], tripId);
    if (!session) return res.status(401).json({ error: 'Sign in with your PIN to continue.' });

    const tripRes = await sql`SELECT data FROM trips WHERE trip_id = ${tripId} LIMIT 1;`;
    if (tripRes.rows.length === 0) return res.status(404).json({ error: 'Trip not found' });
    const trip = tripRes.rows[0].data || {};
    const me = findTraveler(trip, session.phone);
    if (!me) return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });
    if (!mayAddExpenses(trip, session.phone)) {
      return res.status(403).json({ error: 'Only a travel lead can add expenses directly. Send a request instead.' });
    }
    const isAdmin = normalizePhone(trip.adminPhone) === session.phone;
    const now = new Date().toISOString();
    const log = (action, detail) => JSON.stringify([{
      id: 'a_' + randomBytes(4).toString('hex'), timestamp: now, actor: me.name, action, detail: String(detail).slice(0, 240)
    }]);
    const money = (n) => Number(n).toFixed(2);

    if (body.action === 'add_expense') {
      if ((trip.expenses || []).length >= MAX_EXPENSES) return res.status(409).json({ error: 'This trip has too many expenses.' });
      const checked = validateDirectExpense(body.expense, trip);
      if (checked.error) return res.status(400).json({ error: checked.error });
      const expense = {
        ...checked.expense,
        id: 'e_' + randomBytes(5).toString('hex'),
        addedBy: me.name,
        addedByPhone: session.phone,
        addedAt: now
      };
      await sql`
        UPDATE trips
        SET data = jsonb_set(
              jsonb_set(data, '{expenses}', ${JSON.stringify([expense])}::jsonb || COALESCE(data->'expenses', '[]'::jsonb)),
              '{activityLog}', ${log('Added Expense', `${expense.description} (${money(expense.baseAmount)})`)}::jsonb || COALESCE(data->'activityLog', '[]'::jsonb)
            ),
            updated_at = NOW()
        WHERE trip_id = ${tripId};
      `;
      return res.status(200).json({ ok: true, id: expense.id });
    }

    if (body.action === 'update_expense' || body.action === 'delete_expense') {
      const id = String(body.id || '');
      if (body.action === 'delete_expense' && !isAdmin) {
        return res.status(403).json({ error: 'Only the trip admin can delete expenses. Ask them to remove it.' });
      }
      const existing = (trip.expenses || []).find(e => e && e.id === id);
      if (!existing) return res.status(404).json({ error: 'That expense no longer exists.' });
      if (!isAdmin && existing.addedByPhone !== session.phone) {
        return res.status(403).json({ error: 'You can only change expenses you added.' });
      }

      if (body.action === 'delete_expense') {
        await removeExpense(tripId, id, me.name, existing.description, session.phone);
        return res.status(200).json({ ok: true });
      }

      const checked = validateDirectExpense(body.expense, trip);
      if (checked.error) return res.status(400).json({ error: checked.error });
      const updated = {
        ...checked.expense,
        id,
        addedBy: existing.addedBy,
        addedByPhone: existing.addedByPhone,
        addedAt: existing.addedAt
      };
      await sql`
        UPDATE trips
        SET data = jsonb_set(
              jsonb_set(data, '{expenses}', COALESCE((
                SELECT jsonb_agg(CASE WHEN item->>'id' = ${id} THEN ${JSON.stringify(updated)}::jsonb ELSE item END ORDER BY ord)
                FROM jsonb_array_elements(data->'expenses') WITH ORDINALITY AS t(item, ord)
              ), '[]'::jsonb)),
              '{activityLog}', ${log('Edited Expense', `${updated.description} (${money(updated.baseAmount)})`)}::jsonb || COALESCE(data->'activityLog', '[]'::jsonb)
            ),
            updated_at = NOW()
        WHERE trip_id = ${tripId};
      `;
      return res.status(200).json({ ok: true, id });
    }

    return res.status(400).json({ error: 'Unknown expense action.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
