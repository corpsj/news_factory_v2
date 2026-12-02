/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 서버와 브라우저가 함께 쓰는 질의 빌더.
 * 호출 형태(.from().select().eq() ...)를 QuerySpec으로 기록하고,
 * 실제 실행은 주입된 executor(D1 직접 실행 또는 관리자 API 호출)가 맡는다.
 */

export type Primitive = string | number | boolean | null;

export type Filter =
  | { op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike"; col: string; val: Primitive }
  | { op: "in"; col: string; val: Primitive[] }
  | { op: "is"; col: string; val: null | boolean }
  | { op: "notnull"; col: string }
  | { op: "notlike"; col: string; val: string }
  | { op: "or"; expr: string };

export type Action = "select" | "insert" | "update" | "delete" | "upsert";

export type Row = Record<string, unknown>;

export interface QuerySpec {
  table: string;
  action: Action;
  select?: string;
  count?: boolean;
  head?: boolean;
  filters: Filter[];
  orders: { col: string; asc: boolean }[];
  limit?: number;
  range?: [number, number];
  single?: "single" | "maybe";
  values?: Row | Row[];
  returning?: boolean;
  onConflict?: string;
}

export interface DbError {
  message: string;
  code?: string;
}

export interface QueryResult<T = unknown> {
  data: T | null;
  error: DbError | null;
  count: number | null;
}

export type Executor = (spec: QuerySpec) => Promise<QueryResult>;

export class QueryBuilder<T = Row[]> implements PromiseLike<QueryResult<T>> {
  private spec: QuerySpec;

  constructor(
    private readonly executor: Executor,
    table: string,
  ) {
    this.spec = { table, action: "select", filters: [], orders: [] };
  }

  select(columns = "*", options?: { count?: "exact"; head?: boolean }): QueryBuilder<any[]> {
    if (this.spec.action === "select") {
      this.spec.select = columns;
    } else {
      this.spec.returning = true;
      this.spec.select = columns;
    }
    if (options?.count) this.spec.count = true;
    if (options?.head) this.spec.head = true;
    return this as QueryBuilder<any[]>;
  }

  insert(values: Row | Row[]): QueryBuilder<any[]> {
    this.spec.action = "insert";
    this.spec.values = values;
    return this as QueryBuilder<any[]>;
  }

  update(values: Row): QueryBuilder<any[]> {
    this.spec.action = "update";
    this.spec.values = values;
    return this as QueryBuilder<any[]>;
  }

  upsert(values: Row | Row[], options?: { onConflict?: string }): QueryBuilder<any[]> {
    this.spec.action = "upsert";
    this.spec.values = values;
    this.spec.onConflict = options?.onConflict;
    return this as QueryBuilder<any[]>;
  }

  delete(options?: { count?: "exact" }): QueryBuilder<any[]> {
    this.spec.action = "delete";
    if (options?.count) this.spec.count = true;
    return this as QueryBuilder<any[]>;
  }

  eq(col: string, val: Primitive) { this.spec.filters.push({ op: "eq", col, val }); return this; }
  neq(col: string, val: Primitive) { this.spec.filters.push({ op: "neq", col, val }); return this; }
  gt(col: string, val: Primitive) { this.spec.filters.push({ op: "gt", col, val }); return this; }
  gte(col: string, val: Primitive) { this.spec.filters.push({ op: "gte", col, val }); return this; }
  lt(col: string, val: Primitive) { this.spec.filters.push({ op: "lt", col, val }); return this; }
  lte(col: string, val: Primitive) { this.spec.filters.push({ op: "lte", col, val }); return this; }
  like(col: string, val: string) { this.spec.filters.push({ op: "like", col, val }); return this; }
  ilike(col: string, val: string) { this.spec.filters.push({ op: "ilike", col, val }); return this; }
  in(col: string, val: Primitive[]) { this.spec.filters.push({ op: "in", col, val }); return this; }
  is(col: string, val: null | boolean) { this.spec.filters.push({ op: "is", col, val }); return this; }
  not(col: string, operator: "is" | "like", val: null | string) {
    if (operator === "is" && val === null) this.spec.filters.push({ op: "notnull", col });
    else if (operator === "like" && typeof val === "string") this.spec.filters.push({ op: "notlike", col, val });
    else throw new Error("지원하지 않는 not() 조합입니다.");
    return this;
  }
  or(expr: string) { this.spec.filters.push({ op: "or", expr }); return this; }

  order(col: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.spec.orders.push({ col, asc: options?.ascending ?? true });
    return this;
  }
  limit(n: number) { this.spec.limit = n; return this; }
  range(from: number, to: number) { this.spec.range = [from, to]; return this; }
  single(): QueryBuilder<any> { this.spec.single = "single"; return this as unknown as QueryBuilder<any>; }
  maybeSingle(): QueryBuilder<any> { this.spec.single = "maybe"; return this as unknown as QueryBuilder<any>; }

  toSpec(): QuerySpec {
    return this.spec;
  }

  then<R1 = QueryResult<T>, R2 = never>(
    onfulfilled?: ((value: QueryResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return (this.executor(this.spec) as Promise<QueryResult<T>>).then(onfulfilled, onrejected);
  }
}
