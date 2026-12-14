-- Run automatically by /api/health or execute manually in Vercel Postgres Query Editor
CREATE TABLE IF NOT EXISTS trips (
  trip_id VARCHAR(64) PRIMARY KEY,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trips_updated_at ON trips (updated_at DESC);
