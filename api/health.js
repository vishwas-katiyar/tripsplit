import { ensureSchema, dbConfigured } from './_lib/db.js';

export default async function handler(req, res) {
  if (!dbConfigured()) {
    return res.status(500).json({
      ok: false,
      error: 'Missing POSTGRES_URL (or DATABASE_URL). Link a Postgres database in Vercel Storage.'
    });
  }
  try {
    await ensureSchema();
    return res.status(200).json({ ok: true, database: 'connected' });
  } catch (err) {
    const direct = /direct connection|pooled connection/i.test(String(err.message));
    return res.status(500).json({
      ok: false,
      error: err.message,
      ...(direct ? { hint: 'Use the pooled connection string (the host contains "-pooler") for POSTGRES_URL. See the README, step 3 of Deploy.' } : {})
    });
  }
}
