CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shipments (
  id SERIAL PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  zone TEXT NOT NULL,
  weight_kg NUMERIC(6, 2) NOT NULL,
  express BOOLEAN NOT NULL DEFAULT false,
  price NUMERIC(10, 2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'created',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shipments_created_at ON shipments (created_at DESC);
