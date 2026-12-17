import { randomBytes } from 'node:crypto';
import { sql } from './db.js';
import { normalizePhone } from './tripAuth.js';

const CATEGORIES = ['Accommodation', 'Food & Dining', 'Transportation', 'Activities', 'Groceries', 'Shopping', 'Other'];
const SPLIT_MODES = ['equal', 'exact', 'percent', 'shares'];
const TOLERANCE = 0.02;
const MAX_RECEIPT_CHARS = 1_500_000;

const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const sum = (list) => Math.round(list.reduce((s, x) => s + x.amount, 0) * 100) / 100;

export function findTraveler(trip, phone) {
  return (Array.isArray(trip.travelers) ? trip.travelers : [])
    .find(t => t && normalizePhone(t.phone) === phone) || null;
}

// A travel lead (or the admin) may write expenses straight into the ledger.
export function mayAddExpenses(trip, phone) {
  const t = findTraveler(trip, phone);
  if (!t) return false;
  const isAdmin = normalizePhone(trip.adminPhone) === phone;
  return isAdmin || t.canAddExpenses === true;
}

// "Recently deleted": deleted expenses are kept in the trip document as
// trash: [{ expense, deletedAt, deletedBy, deletedByPhone? }], newest first.
export const TRASH_DAYS = 7;
export const TRASH_MAX = 50;
const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000;

// Cleans a trash list from a client: valid entries only, no receipt images, nothing older than 7 days,
// newest first, at most 50.
export function cleanTrash(list, nowMs = Date.now()) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const exp = entry.expense;
    if (!exp || typeof exp !== 'object' || Array.isArray(exp) || typeof exp.id !== 'string' || !exp.id) continue;
    const at = Date.parse(entry.deletedAt);
    if (!Number.isFinite(at) || nowMs - at > TRASH_MS || at > nowMs + 24 * 60 * 60 * 1000) continue;
    const { receiptData, ...bare } = exp; // eslint-disable-line no-unused-vars
    const clean = {
      expense: bare,
      deletedAt: new Date(at).toISOString(),
      deletedBy: String(entry.deletedBy || '').slice(0, 60)
    };
    if (entry.deletedByPhone) clean.deletedByPhone = normalizePhone(entry.deletedByPhone);
    out.push(clean);
  }
  out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  return out.slice(0, TRASH_MAX);
}

// Moves one expense into the trash and logs it, in a single UPDATE that does not rewrite the rest of the document.
// Returns false when the expense was not there (already deleted).
export async function removeExpense(tripId, expenseId, actorName, description, actorPhone = '') {
  const now = new Date();
  const log = JSON.stringify([{
    id: 'a_' + randomBytes(4).toString('hex'), timestamp: now.toISOString(),
    actor: actorName, action: 'Deleted Expense', detail: String(description || '').slice(0, 240)
  }]);
  const cutoff = new Date(now.getTime() - TRASH_MS).toISOString();
  const { rows } = await sql`
    UPDATE trips
    SET data = jsonb_set(
          jsonb_set(
            jsonb_set(data, '{expenses}', COALESCE((
              SELECT jsonb_agg(item ORDER BY ord)
              FROM jsonb_array_elements(data->'expenses') WITH ORDINALITY AS t(item, ord)
              WHERE item->>'id' <> ${expenseId}
            ), '[]'::jsonb)),
            '{activityLog}', ${log}::jsonb || COALESCE(data->'activityLog', '[]'::jsonb)
          ),
          '{trash}', COALESCE((
            SELECT jsonb_agg(x.item ORDER BY x.ord)
            FROM (
              SELECT item, ord
              FROM jsonb_array_elements(
                jsonb_build_array(jsonb_build_object(
                  'expense', (
                    SELECT e.item - 'receiptData'
                    FROM jsonb_array_elements(data->'expenses') AS e(item)
                    WHERE e.item->>'id' = ${expenseId}
                    LIMIT 1
                  ),
                  'deletedAt', ${now.toISOString()}::text,
                  'deletedBy', ${String(actorName || '').slice(0, 60)}::text,
                  'deletedByPhone', ${actorPhone}::text
                )) || COALESCE(data->'trash', '[]'::jsonb)
              ) WITH ORDINALITY AS t(item, ord)
              WHERE (item->>'deletedAt') > ${cutoff}::text
              ORDER BY ord
              LIMIT ${TRASH_MAX}
            ) x
          ), '[]'::jsonb)
        ),
        updated_at = NOW()
    WHERE trip_id = ${tripId}
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(data->'expenses') AS e(item) WHERE e.item->>'id' = ${expenseId}
      )
    RETURNING trip_id;
  `;
  return rows.length > 0;
}

// Strict validation: these land in the ledger without a human review, so the maths must already add up
// and everyone named must really be on the trip.
export function validateDirectExpense(raw, trip) {
  if (!raw || typeof raw !== 'object') return { error: 'Missing expense details.' };
  const known = new Set((Array.isArray(trip.travelers) ? trip.travelers : []).map(t => t && t.id));
  const description = String(raw.description || '').trim().slice(0, 200);
  if (!description) return { error: 'Add a description.' };
  if (!positive(raw.amount) || !positive(raw.baseAmount)) return { error: 'Enter a positive amount.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || ''))) return { error: 'Choose a date.' };

  const paidByPool = raw.paidByPool === true;
  let payers = [];
  if (!paidByPool) {
    if (!Array.isArray(raw.payers) || raw.payers.length === 0 || raw.payers.length > 60) return { error: 'Choose who paid.' };
    payers = raw.payers.map(p => ({ travelerId: String(p && p.travelerId || ''), amount: Number(p && p.amount) }));
    if (payers.some(p => !known.has(p.travelerId) || !positive(p.amount))) return { error: 'The payers are not valid for this trip.' };
    if (Math.abs(sum(payers) - raw.baseAmount) > TOLERANCE) return { error: 'The amounts paid must add up to the total.' };
  }

  if (!Array.isArray(raw.splits) || raw.splits.length === 0 || raw.splits.length > 60) return { error: 'Choose who shares this expense.' };
  const splits = raw.splits.map(s => {
    const out = { travelerId: String(s && s.travelerId || ''), amount: Number(s && s.amount) };
    if (s && s.weight !== undefined) out.weight = Number(s.weight) || 0;
    return out;
  });
  if (splits.some(s => !known.has(s.travelerId) || !Number.isFinite(s.amount) || s.amount < 0)) {
    return { error: 'The split is not valid for this trip.' };
  }
  if (Math.abs(sum(splits) - raw.baseAmount) > TOLERANCE) return { error: 'The split must add up to the total.' };

  const receipt = typeof raw.receiptData === 'string' && raw.receiptData.startsWith('data:image/') &&
    raw.receiptData.length <= MAX_RECEIPT_CHARS ? raw.receiptData : null;

  const place = String(raw.place || '').trim().slice(0, 60);

  return {
    expense: {
      ...(place ? { place } : {}),
      date: raw.date,
      category: CATEGORIES.includes(raw.category) ? raw.category : 'Other',
      description,
      amount: raw.amount,
      currency: /^[A-Z]{3}$/.test(String(raw.currency || '')) ? raw.currency : 'INR',
      fxRate: positive(raw.fxRate) ? raw.fxRate : 1,
      baseAmount: raw.baseAmount,
      paidByPool,
      payers,
      splitMode: SPLIT_MODES.includes(raw.splitMode) ? raw.splitMode : 'equal',
      splits,
      receiptData: receipt
    }
  };
}
