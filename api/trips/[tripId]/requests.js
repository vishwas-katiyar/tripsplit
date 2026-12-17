import { randomBytes } from 'node:crypto';
import { sql, ensureSchema, dbConfigured } from '../../_lib/db.js';
import { getTripSession, normalizePhone } from '../../_lib/tripAuth.js';
import { findTraveler, mayAddExpenses, removeExpense } from '../../_lib/expenses.js';

const MAX_PENDING_PER_MEMBER = 20;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

function parseBody(body) {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

const finitePositive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

// Keeps only the fields an expense request may carry, and rejects obviously broken ones.
function cleanExpense(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Missing expense details.' };
  const description = String(raw.description || '').trim().slice(0, 200);
  if (!description) return { error: 'Add a description.' };
  if (!finitePositive(raw.amount) || !finitePositive(raw.baseAmount)) return { error: 'Enter a positive amount.' };
  if (!Array.isArray(raw.payers) || raw.payers.length === 0 || raw.payers.length > 60) {
    return { error: 'Choose who paid.' };
  }
  if (!Array.isArray(raw.splits) || raw.splits.length === 0 || raw.splits.length > 60) {
    return { error: 'Choose who shares this expense.' };
  }
  const place = String(raw.place || '').trim().slice(0, 60);
  return {
    expense: {
      ...(place ? { place } : {}),
      date: String(raw.date || '').slice(0, 10),
      category: String(raw.category || 'Other').slice(0, 40),
      description,
      amount: raw.amount,
      currency: String(raw.currency || '').slice(0, 3),
      fxRate: finitePositive(raw.fxRate) ? raw.fxRate : 1,
      baseAmount: raw.baseAmount,
      paidByPool: false, // members can never spend from the pool; the admin can change this when approving
      payers: raw.payers.map(p => ({ travelerId: String(p && p.travelerId || '').slice(0, 64), amount: Number(p && p.amount) || 0 })),
      splitMode: String(raw.splitMode || 'equal').slice(0, 10),
      splits: raw.splits.map(s => {
        const out = { travelerId: String(s && s.travelerId || '').slice(0, 64), amount: Number(s && s.amount) || 0 };
        if (s && s.weight !== undefined) out.weight = Number(s.weight) || 0;
        return out;
      }),
      receiptData: typeof raw.receiptData === 'string' && raw.receiptData.startsWith('data:image/') ? raw.receiptData : null
    }
  };
}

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
    const adminPhone = normalizePhone(trip.adminPhone);
    const isAdmin = Boolean(adminPhone && session.phone === adminPhone);
    const invited = (Array.isArray(trip.travelers) ? trip.travelers : [])
      .some(t => normalizePhone(t && t.phone) === session.phone);
    if (!invited) return res.status(403).json({ error: 'This mobile number is not invited to this trip.' });

    if (body.action === 'submit') {
      if (isAdmin) return res.status(400).json({ error: 'As admin, add the expense directly.' });
      const cleaned = cleanExpense(body.expense);
      if (cleaned.error) return res.status(400).json({ error: cleaned.error });
      const payload = JSON.stringify(cleaned.expense);
      if (Buffer.byteLength(payload) > MAX_REQUEST_BYTES) {
        return res.status(413).json({ error: 'The receipt image is too large. Remove it and try again.' });
      }
      const pending = await sql`
        SELECT COUNT(*)::int AS n FROM trip_requests
        WHERE trip_id = ${tripId} AND phone = ${session.phone} AND status = 'pending';
      `;
      if (pending.rows[0].n >= MAX_PENDING_PER_MEMBER) {
        return res.status(429).json({ error: 'You have too many pending requests. Wait for the admin to review them.' });
      }
      const id = randomBytes(8).toString('hex');
      await sql`
        INSERT INTO trip_requests (id, trip_id, phone, payload)
        VALUES (${id}, ${tripId}, ${session.phone}, ${payload}::jsonb);
      `;
      return res.status(200).json({ ok: true, id });
    }

    // A travel lead cannot delete, so they ask. Only for expenses they added themselves.
    if (body.action === 'request_delete') {
      if (isAdmin) return res.status(400).json({ error: 'As admin, delete the expense directly.' });
      if (!mayAddExpenses(trip, session.phone)) return res.status(403).json({ error: 'Only a travel lead can ask for this.' });
      const targetId = String(body.id || '');
      const target = (trip.expenses || []).find(e => e && e.id === targetId);
      if (!target) return res.status(404).json({ error: 'That expense no longer exists.' });
      if (target.addedByPhone !== session.phone) {
        return res.status(403).json({ error: 'You can only ask to delete expenses you added.' });
      }
      const dup = await sql`
        SELECT id FROM trip_requests
        WHERE trip_id = ${tripId} AND phone = ${session.phone} AND status = 'pending'
          AND payload->>'kind' = 'delete' AND payload->>'targetId' = ${targetId}
        LIMIT 1;
      `;
      if (dup.rows.length) return res.status(409).json({ error: 'You already asked the admin to delete this.' });
      const pending = await sql`
        SELECT COUNT(*)::int AS n FROM trip_requests
        WHERE trip_id = ${tripId} AND phone = ${session.phone} AND status = 'pending';
      `;
      if (pending.rows[0].n >= MAX_PENDING_PER_MEMBER) {
        return res.status(429).json({ error: 'You have too many pending requests. Wait for the admin to review them.' });
      }
      const payload = JSON.stringify({
        kind: 'delete',
        targetId,
        reason: String(body.reason || '').trim().slice(0, 200),
        // a small snapshot so the admin can recognise the bill even after it is edited
        date: target.date, category: target.category, description: String(target.description || '').slice(0, 200),
        amount: target.amount, currency: target.currency, fxRate: target.fxRate || 1, baseAmount: target.baseAmount,
        paidByPool: false, payers: [], splitMode: 'equal', splits: [], receiptData: null
      });
      const id = randomBytes(8).toString('hex');
      await sql`
        INSERT INTO trip_requests (id, trip_id, phone, payload)
        VALUES (${id}, ${tripId}, ${session.phone}, ${payload}::jsonb);
      `;
      return res.status(200).json({ ok: true, id });
    }

    if (body.action === 'withdraw') {
      const { rows } = await sql`
        DELETE FROM trip_requests
        WHERE id = ${String(body.id || '')} AND trip_id = ${tripId}
          AND phone = ${session.phone} AND status = 'pending'
        RETURNING id;
      `;
      if (rows.length === 0) return res.status(404).json({ error: 'That request can no longer be withdrawn.' });
      return res.status(200).json({ ok: true });
    }

    if (body.action === 'decide') {
      if (!isAdmin) return res.status(403).json({ error: 'Only the trip admin can review requests.' });
      const decision = body.decision === 'approve' ? 'approved' : body.decision === 'reject' ? 'rejected' : '';
      if (!decision) return res.status(400).json({ error: 'Unknown decision.' });
      const found = await sql`
        SELECT status, payload FROM trip_requests WHERE id = ${String(body.id || '')} AND trip_id = ${tripId} LIMIT 1;
      `;
      if (found.rows.length === 0) return res.status(404).json({ error: 'Request not found.' });
      const current = found.rows[0].status;
      const requested = found.rows[0].payload || {};
      if (current === decision) return res.status(200).json({ ok: true, status: current }); // idempotent
      if (current !== 'pending') return res.status(409).json({ error: `This request was already ${current}.` });
      const note = String(body.note || '').slice(0, 200);
      if (decision === 'approved' && requested.kind === 'delete') {
        // approving a delete request performs the delete here, so it is one safe step
        const live = (trip.expenses || []).find(e => e && e.id === requested.targetId);
        if (live) {
          const me = findTraveler(trip, session.phone);
          await removeExpense(tripId, requested.targetId, me ? me.name : 'Admin', live.description, session.phone);
        }
      }
      const expenseId = decision === 'approved' ? String(body.expenseId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
      await sql`
        UPDATE trip_requests
        SET status = ${decision}, note = ${note}, expense_id = ${expenseId}, decided_at = NOW()
        WHERE id = ${String(body.id)} AND trip_id = ${tripId};
      `;
      return res.status(200).json({ ok: true, status: decision });
    }

    return res.status(400).json({ error: 'Unknown request action.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
