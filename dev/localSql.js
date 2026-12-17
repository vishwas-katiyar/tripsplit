// Local-development stand-in for `@vercel/postgres`'s `sql` tag, backed by PGlite
// (a real Postgres compiled to WASM). Only used when LOCAL_DB=1.
import { PGlite } from '@electric-sql/pglite';

const dataDir = process.env.LOCAL_DB_DIR; // e.g. ".local-db"; unset = in-memory
const db = new PGlite(dataDir || undefined);

export async function sql(strings, ...values) {
  let text = strings[0];
  for (let i = 0; i < values.length; i++) text += `$${i + 1}${strings[i + 1]}`;
  const params = values.map(v => (v instanceof Date ? v.toISOString() : v));
  const result = await db.query(text, params);
  return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
}
