import { sql } from '@vercel/postgres';

if (!process.env.POSTGRES_URL && process.env.DATABASE_URL) {
  process.env.POSTGRES_URL = process.env.DATABASE_URL;
}

export default async function handler(req, res) {
  if (!process.env.POSTGRES_URL) {
    return res.status(500).json({
      ok: false,
      error: 'Missing POSTGRES_URL (or DATABASE_URL). Link a Postgres database in Vercel Storage.'
    });
  }
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS trips (
        trip_id VARCHAR(64) PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;
    return res.status(200).json({ ok: true, database: 'connected' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
