import { readFileSync, readdirSync } from "node:fs";
import type { D1Like, D1Result, D1Statement } from "@/lib/cf/bindings";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** node:sqlite를 D1 인터페이스로 감싸 실제 마이그레이션 스키마로 질의를 검증한다. */
export async function makeD1(): Promise<D1Like> {
  const { DatabaseSync } = (await import("node:" + "sqlite")) as any;
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync("migrations").sort()) {
    sqlite.exec(readFileSync(`migrations/${f}`, "utf8"));
  }

  const stmt = (sql: string, params: unknown[] = []): D1Statement => ({
    bind: (...values) => stmt(sql, values),
    async all<T>() {
      const rows = sqlite.prepare(sql).all(...(params as never[])) as T[];
      return { results: rows, meta: {} } as D1Result<T>;
    },
    async first<T>() {
      const row = sqlite.prepare(sql).get(...(params as never[]));
      return (row ?? null) as T | null;
    },
    async run() {
      const info = sqlite.prepare(sql).run(...(params as never[]));
      return { results: [], meta: { changes: Number(info.changes) } };
    },
  });

  return {
    prepare: (sql) => stmt(sql),
    async batch(statements) {
      const out: D1Result[] = [];
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) out.push(await s.all());
        sqlite.exec("COMMIT");
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
      return out;
    },
  };
}
