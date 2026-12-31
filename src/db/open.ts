import { readdir } from "node:fs/promises";
import SqliteDatabase from "better-sqlite3";
import {
  CompiledQuery,
  type DatabaseConnection,
  Kysely,
  SqliteDialect,
  SqliteDriver,
  sql,
} from "kysely";
import { type Migration, Migrator } from "kysely/migration";
import type { Database } from "./schema.ts";

export type Db = Kysely<Database>;

/** 事务一开始就取得写锁，避免两个进程各自读到旧事实后再写入。 */
class ImmediateSqliteDriver extends SqliteDriver {
  override async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("begin immediate"));
  }
}

class ImmediateSqliteDialect extends SqliteDialect {
  readonly #database: SqliteDatabase.Database;

  constructor(database: SqliteDatabase.Database) {
    super({ database });
    this.#database = database;
  }

  override createDriver() {
    return new ImmediateSqliteDriver({ database: this.#database });
  }
}

/** 打开数据库并补齐迁移。file 可为 ":memory:"。 */
export async function openDatabase(file: string): Promise<Db> {
  const sqlite = new SqliteDatabase(file, { timeout: 5000 });
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = new Kysely<Database>({ dialect: new ImmediateSqliteDialect(sqlite) });
  await migrate(db);
  return db;
}

/** 只读事务：多次读取取自同一时点，且不占写锁。 */
export async function readOnly<T>(db: Db, read: (tx: Db) => Promise<T>): Promise<T> {
  return db.connection().execute(async (connection) => {
    await sql`begin`.execute(connection);
    try {
      return await read(connection);
    } finally {
      await sql`rollback`.execute(connection);
    }
  });
}

/** 空闲空间超过一半时整理数据库，让文件变小。只用于 SQLite。 */
export async function compact(db: Db): Promise<void> {
  const { rows } = await sql<{ free: number; total: number }>`
    select freelist_count as free, page_count as total
    from pragma_freelist_count, pragma_page_count`.execute(db);
  const [size] = rows;
  if (!size || size.free * 2 <= size.total) return;
  await sql`vacuum`.execute(db);
  await sql`pragma wal_checkpoint(truncate)`.execute(db);
}

/** migrations 目录下的文件按文件名执行，新增迁移只需加文件。 */
async function migrate(db: Db): Promise<void> {
  const directory = new URL("./migrations/", import.meta.url);
  const migrator = new Migrator({
    db,
    allowUnorderedMigrations: true,
    provider: {
      async getMigrations() {
        const migrations: Record<string, Migration> = {};
        for (const file of (await readdir(directory)).sort()) {
          if (/^\d+_\w+\.[jt]s$/.test(file)) {
            migrations[file.replace(/\.[jt]s$/, "")] = await import(new URL(file, directory).href);
          }
        }
        return migrations;
      },
    },
  });
  const { error } = await migrator.migrateToLatest();
  if (error) throw error;
}
