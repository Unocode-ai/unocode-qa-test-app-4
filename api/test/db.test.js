import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { createPool, migrate, seedAdmin } from '../src/db.js';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
const sqlFiles = () => readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
const fakePool = () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) });

describe('seedAdmin', () => {
  it('[B1.1] [characterisation] queries once with [email, bcrypt hash of the password]', async () => {
    const pool = fakePool();
    await seedAdmin(pool, 'a@x.com', 'secret-pw');
    expect(pool.query).toHaveBeenCalledTimes(1);
    const [, params] = pool.query.mock.calls[0];
    expect(params).toHaveLength(2);
    expect(params[0]).toBe('a@x.com');
    expect(params[1]).not.toBe('secret-pw');
    expect(params[1]).toMatch(/^\$2[aby]\$/);
    expect(await bcrypt.compare('secret-pw', params[1])).toBe(true);
    expect(await bcrypt.compare('other-pw', params[1])).toBe(false);
  });

  it('[B1.2] [characterisation] sends an INSERT ... ON CONFLICT (email) DO UPDATE upsert each time and never throws', async () => {
    const pool = fakePool();
    await expect(seedAdmin(pool, 'a@x.com', 'secret-pw')).resolves.toBeUndefined();
    await expect(seedAdmin(pool, 'a@x.com', 'secret-pw')).resolves.toBeUndefined();
    expect(pool.query).toHaveBeenCalledTimes(2);
    for (const [sql] of pool.query.mock.calls) {
      const flat = sql.replace(/\s+/g, ' ');
      expect(flat).toMatch(/INSERT INTO users/i);
      expect(flat).toMatch(/ON CONFLICT \(email\) DO UPDATE SET password_hash/i);
    }
  });

  it('[B1.1] hashes with bcrypt cost factor 10', async () => {
    const pool = fakePool();
    await seedAdmin(pool, 'a@x.com', 'secret-pw');
    expect(bcrypt.getRounds(pool.query.mock.calls[0][1][1])).toBe(10);
  });

  it('[B1.2] binds email to $1 and password hash to $2 in the right columns', async () => {
    const pool = fakePool();
    await seedAdmin(pool, 'a@x.com', 'secret-pw');
    const flat = pool.query.mock.calls[0][0].replace(/\s+/g, ' ');
    expect(flat).toMatch(/INSERT INTO users \(email, password_hash\) VALUES \(\$1, \$2\)/i);
    expect(flat).not.toMatch(/\$3/);
  });

  it('[B1.3] re-hashes on every call: a new password for the same email yields a different hash', async () => {
    const pool = fakePool();
    await seedAdmin(pool, 'a@x.com', 'first-pw');
    await seedAdmin(pool, 'a@x.com', 'second-pw');
    const h1 = pool.query.mock.calls[0][1][1];
    const h2 = pool.query.mock.calls[1][1][1];
    expect(h2).not.toBe(h1);
    expect(await bcrypt.compare('second-pw', h2)).toBe(true);
    expect(await bcrypt.compare('first-pw', h2)).toBe(false);
  });

  it('[B1.3] same password hashed twice still produces different hashes (salted)', async () => {
    const pool = fakePool();
    await seedAdmin(pool, 'a@x.com', 'same-pw');
    await seedAdmin(pool, 'a@x.com', 'same-pw');
    expect(pool.query.mock.calls[1][1][1]).not.toBe(pool.query.mock.calls[0][1][1]);
  });

  it('[B1.2] [characterisation] propagates a database error', async () => {
    const pool = { query: vi.fn().mockRejectedValue(new Error('db down')) };
    await expect(seedAdmin(pool, 'a@x.com', 'pw')).rejects.toThrow('db down');
  });
});

describe('migrate', () => {
  it('[B1.4] [characterisation] runs one query per .sql file in sorted order; first is 001_init.sql', async () => {
    const pool = fakePool();
    await migrate(pool);
    const files = sqlFiles();
    expect(pool.query).toHaveBeenCalledTimes(files.length);
    files.forEach((f, i) => {
      expect(pool.query.mock.calls[i][0]).toBe(readFileSync(path.join(migrationsDir, f), 'utf8'));
    });
    expect(files[0]).toBe('001_init.sql');
    const first = pool.query.mock.calls[0][0];
    expect(first).toBe(readFileSync(path.join(migrationsDir, '001_init.sql'), 'utf8'));
    expect(first).toContain('CREATE TABLE IF NOT EXISTS users');
    expect(first).toContain('CREATE TABLE IF NOT EXISTS shipments');
  });

  it('[B1.5] [characterisation] is idempotent: all DDL uses IF NOT EXISTS and reruns send the same statements', async () => {
    for (const f of sqlFiles()) {
      const sql = readFileSync(path.join(migrationsDir, f), 'utf8');
      const stmts = sql.split(';').map((s) => s.trim()).filter(Boolean);
      for (const s of stmts) {
        if (/^(CREATE|ALTER|DROP)\b/i.test(s)) expect(s).toMatch(/IF (NOT )?EXISTS/i);
      }
    }
    const pool = fakePool();
    await migrate(pool);
    await expect(migrate(pool)).resolves.toBeUndefined();
    const n = sqlFiles().length;
    expect(pool.query).toHaveBeenCalledTimes(2 * n);
    expect(pool.query.mock.calls.slice(n).map((c) => c[0])).toEqual(
      pool.query.mock.calls.slice(0, n).map((c) => c[0]),
    );
  });

  it('[B1.6] [characterisation] propagates a query error and stops running further files', async () => {
    const pool = { query: vi.fn().mockRejectedValue(new Error('boom')) };
    await expect(migrate(pool)).rejects.toThrow('boom');
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
});

describe('createPool', () => {
  it('[B1.7] [characterisation] returns a pg.Pool with the given connectionString and max 10, without connecting', async () => {
    const pool = createPool('postgres://u:p@localhost:1/none');
    try {
      expect(pool.options.connectionString).toBe('postgres://u:p@localhost:1/none');
      expect(pool.options.max).toBe(10);
      expect(pool.totalCount).toBe(0);
    } finally {
      await pool.end();
    }
  });
});

describe('001_init.sql schema text', () => {
  const sql = () => readFileSync(path.join(migrationsDir, '001_init.sql'), 'utf8');
  const tableBody = (name) => {
    const m = sql().match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\(([\\s\\S]*?)\\n\\);`, 'i'));
    expect(m).not.toBeNull();
    return m[1];
  };
  const column = (table, col) => {
    const line = tableBody(table)
      .split('\n')
      .map((l) => l.trim().replace(/,$/, ''))
      .find((l) => l.startsWith(`${col} `));
    expect(line, `column ${table}.${col}`).toBeDefined();
    return line;
  };

  it('[B4.1] declares users.email as UNIQUE', () => {
    expect(column('users', 'email')).toMatch(/\bUNIQUE\b/i);
  });

  it('[B4.1] declares shipments.reference as UNIQUE (backs the reference_taken rule)', () => {
    expect(column('shipments', 'reference')).toMatch(/\bUNIQUE\b/i);
  });

  it("[B4.2] [characterisation] shipments.status defaults to 'created'", () => {
    expect(column('shipments', 'status')).toMatch(/DEFAULT 'created'/i);
  });

  it('[B4.2] [characterisation] shipments.express defaults to false and is BOOLEAN NOT NULL', () => {
    const line = column('shipments', 'express');
    expect(line).toMatch(/BOOLEAN/i);
    expect(line).toMatch(/NOT NULL/i);
    expect(line).toMatch(/DEFAULT false/i);
  });

  it('[B4.3] [characterisation] shipments.weight_kg is NUMERIC(6, 2)', () => {
    expect(column('shipments', 'weight_kg')).toMatch(/NUMERIC\(\s*6\s*,\s*2\s*\)/i);
  });

  it('[B4.3] [characterisation] shipments.price is NUMERIC(10, 2)', () => {
    expect(column('shipments', 'price')).toMatch(/NUMERIC\(\s*10\s*,\s*2\s*\)/i);
  });

  it('[B4.3] [characterisation] 70 kg and cent amounts fit the declared precision', () => {
    const dims = (col) => {
      const m = column('shipments', col).match(/NUMERIC\(\s*(\d+)\s*,\s*(\d+)\s*\)/i);
      return { precision: Number(m[1]), scale: Number(m[2]) };
    };
    const maxOf = ({ precision, scale }) => 10 ** (precision - scale) - 10 ** -scale;
    const w = dims('weight_kg');
    const p = dims('price');
    expect(w.scale).toBe(2);
    expect(p.scale).toBe(2);
    expect(maxOf(w)).toBeGreaterThanOrEqual(70);
    expect(maxOf(p)).toBeGreaterThanOrEqual(12345.67);
  });

  it('[B4.4] [characterisation] shipments.created_by is NOT NULL and REFERENCES users(id)', () => {
    const line = column('shipments', 'created_by');
    expect(line).toMatch(/NOT NULL/i);
    expect(line).toMatch(/REFERENCES users\(id\)/i);
  });

  it('[B4.4] [characterisation] every CREATE statement is idempotent (IF NOT EXISTS)', () => {
    const stmts = sql().split(';').map((s) => s.trim()).filter(Boolean);
    expect(stmts.length).toBeGreaterThanOrEqual(3);
    for (const s of stmts) {
      expect(s).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS /i);
    }
  });
});
