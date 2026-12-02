import type { D1Like } from "@/lib/cf/bindings";
import { getEnv } from "@/lib/cf/bindings";
import { executeD1 } from "./d1";
import { QueryBuilder } from "./query";

/** Supabase 클라이언트처럼 `.from(table)`로 질의를 시작하는 D1 어댑터. */
export interface Db {
  from(table: string): QueryBuilder;
}

export function createDb(d1: D1Like): Db {
  return { from: (table) => new QueryBuilder((spec) => executeD1(d1, spec), table) };
}

export async function getDb(): Promise<Db> {
  const env = await getEnv();
  return createDb(env.DB);
}
