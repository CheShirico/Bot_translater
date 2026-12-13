// Замена D1 для тестов: настоящий SQLite в памяти с той же схемой, что и в migrations.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function fakeD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));

  const db = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return {
        bind: (...values: (string | number | null)[]) => ({
          first: async () => statement.get(...values) ?? null,
          run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
        }),
      };
    },
  };

  const rows = (table: "chats" | "bookings") => sqlite.prepare(`SELECT * FROM ${table}`).all();
  return { db: db as unknown as D1Database, rows };
}
