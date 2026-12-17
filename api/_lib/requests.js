import { sql } from './db.js';
import { normalizePhone } from './tripAuth.js';

// Requests visible to a caller: the admin sees every request, a member sees only their own.
export async function listRequests(tripId, phone, isAdmin, tripData) {
  const { rows } = isAdmin
    ? await sql`
        SELECT id, phone, status, note, expense_id, payload, created_at, decided_at
        FROM trip_requests
        WHERE trip_id = ${tripId}
        ORDER BY created_at DESC
        LIMIT 200;
      `
    : await sql`
        SELECT id, phone, status, note, expense_id, payload, created_at, decided_at
        FROM trip_requests
        WHERE trip_id = ${tripId} AND phone = ${phone}
        ORDER BY created_at DESC
        LIMIT 200;
      `;
  const travelers = Array.isArray(tripData && tripData.travelers) ? tripData.travelers : [];
  return rows.map(r => {
    const who = travelers.find(t => normalizePhone(t && t.phone) === normalizePhone(r.phone));
    return {
      id: r.id,
      phone: normalizePhone(r.phone),
      name: who ? who.name : 'Former traveler',
      status: r.status,
      note: r.note || '',
      expenseId: r.expense_id || '',
      createdAt: r.created_at,
      decidedAt: r.decided_at,
      expense: r.payload
    };
  });
}
