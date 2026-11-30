/**
 * Test double for expo-sqlite backed by Node's built-in SQLite (node:sqlite).
 * Implements the async API subset the app uses, with a real on-disk database so tests
 * can "kill" and "restart" the app and check that data survives.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite');

type Param = string | number | null | Uint8Array;

function norm(params: unknown[]): Param[] {
  const flat = params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;
  return flat.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Param)));
}

const dbDir = () => (globalThis as any).__SQLITE_DIR__ as string;

class Statement {
  constructor(private st: any) {}
  async executeAsync(...params: unknown[]) {
    const r = this.st.run(...norm(params));
    return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }
  async finalizeAsync() {}
}

export class SQLiteDatabase {
  private db: any;
  constructor(public path: string) {
    this.db = new DatabaseSync(path);
  }
  async execAsync(sql: string) {
    this.db.exec(sql);
  }
  async runAsync(sql: string, ...params: unknown[]) {
    const r = this.db.prepare(sql).run(...norm(params));
    return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }
  async getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null> {
    return (this.db.prepare(sql).get(...norm(params)) as T) ?? null;
  }
  async getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]> {
    return this.db.prepare(sql).all(...norm(params)) as T[];
  }
  async *getEachAsync<T>(sql: string, ...params: unknown[]): AsyncIterableIterator<T> {
    for (const row of this.db.prepare(sql).all(...norm(params))) yield row as T;
  }
  async prepareAsync(sql: string) {
    return new Statement(this.db.prepare(sql));
  }
  async withTransactionAsync(fn: () => Promise<void>) {
    this.db.exec('BEGIN');
    try {
      await fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async withExclusiveTransactionAsync(fn: (txn: SQLiteDatabase) => Promise<void>) {
    this.db.exec('BEGIN EXCLUSIVE');
    try {
      await fn(this);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async closeAsync() {
    this.db.close();
  }
}

export async function openDatabaseAsync(name: string): Promise<SQLiteDatabase> {
  return new SQLiteDatabase(`${dbDir()}/${name}`);
}
