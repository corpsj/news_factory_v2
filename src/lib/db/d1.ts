import type { D1Like } from "@/lib/cf/bindings";
import type { Filter, Primitive, QueryResult, QuerySpec, Row } from "./query";

interface TableMeta {
  pk: string;
  bool: string[];
  json: string[];
}

const TABLES: Record<string, TableMeta> = {
  press_releases: { pk: "id", bool: [], json: ["images", "attachments"] },
  articles: { pk: "id", bool: [], json: ["images"] },
  clients: { pk: "id", bool: ["is_active"], json: [] },
  crawl_logs: { pk: "id", bool: [], json: [] },
  delivery_logs: { pk: "id", bool: [], json: ["article_ids"] },
  crawl_settings: { pk: "id", bool: [], json: ["enabled_site_ids", "schedule_hours"] },
};

const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`허용되지 않는 식별자: ${name}`);
  return name;
}

function metaOf(table: string): TableMeta {
  const meta = TABLES[table];
  if (!meta) throw new Error(`알 수 없는 테이블: ${table}`);
  return meta;
}

function encode(meta: TableMeta, col: string, value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (meta.json.includes(col) && value !== null && typeof value !== "string") {
    return JSON.stringify(value);
  }
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return value;
}

function decodeRow(meta: TableMeta, row: Row): Row {
  const out: Row = { ...row };
  for (const col of meta.bool) {
    if (col in out && out[col] !== null) out[col] = Boolean(out[col]);
  }
  for (const col of meta.json) {
    if (col in out) {
      const raw = out[col];
      if (typeof raw === "string") {
        try {
          out[col] = JSON.parse(raw);
        } catch {
          out[col] = [];
        }
      } else if (raw === null) {
        out[col] = [];
      }
    }
  }
  return out;
}

function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let current = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "\\" && i + 1 < input.length) {
      current += ch + input[i + 1];
      i++;
      continue;
    }
    if (ch === '"') inQuote = !inQuote;
    if (!inQuote) {
      if (ch === "(" || ch === "{") depth++;
      if (ch === ")" || ch === "}") depth--;
      if (ch === "," && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current) parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function parseArrayValue(raw: string): string {
  let v = raw.trim();
  if (v.startsWith("{") && v.endsWith("}")) v = v.slice(1, -1);
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  return v.replace(/\\(["\\])/g, "$1");
}

interface Where {
  sql: string;
  params: unknown[];
}

function numericList(values: Primitive[]): string | null {
  if (values.length === 0) return null;
  if (values.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return values.map((v) => String(v)).join(",");
  }
  return null;
}

function buildWhere(meta: TableMeta, filters: Filter[]): Where {
  const clauses: string[] = [];
  const params: unknown[] = [];

  for (const f of filters) {
    if (f.op === "or") {
      const subs: string[] = [];
      for (const part of splitTopLevel(f.expr)) {
        const first = part.indexOf(".");
        const second = part.indexOf(".", first + 1);
        if (first < 0 || second < 0) throw new Error(`or() 형식 오류: ${part}`);
        const col = ident(part.slice(0, first));
        const op = part.slice(first + 1, second);
        const val = part.slice(second + 1);
        if (op === "ilike" || op === "like") {
          subs.push(`${col} LIKE ? ESCAPE '\\'`);
          params.push(val);
        } else if (op === "eq") {
          subs.push(`${col} = ?`);
          params.push(val);
        } else if (op === "cs") {
          subs.push(`EXISTS (SELECT 1 FROM json_each(${col}) WHERE value = ?)`);
          params.push(parseArrayValue(val));
        } else {
          throw new Error(`or() 연산 미지원: ${op}`);
        }
      }
      clauses.push(subs.length ? `(${subs.join(" OR ")})` : "1=0");
      continue;
    }

    const col = ident(f.col);
    switch (f.op) {
      case "eq":
        if (f.val === null) clauses.push(`${col} IS NULL`);
        else {
          clauses.push(`${col} = ?`);
          params.push(encode(meta, col, f.val));
        }
        break;
      case "neq":
        if (f.val === null) clauses.push(`${col} IS NOT NULL`);
        else {
          clauses.push(`(${col} IS NULL OR ${col} <> ?)`);
          params.push(encode(meta, col, f.val));
        }
        break;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const sym = { gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op];
        clauses.push(`${col} ${sym} ?`);
        params.push(encode(meta, col, f.val));
        break;
      }
      case "like":
      case "ilike":
        clauses.push(`${col} LIKE ? ESCAPE '\\'`);
        params.push(f.val);
        break;
      case "in": {
        if (f.val.length === 0) {
          clauses.push("1=0");
          break;
        }
        const inline = numericList(f.val);
        if (inline) {
          clauses.push(`${col} IN (${inline})`);
        } else if (f.val.length > 40) {
          // D1은 쿼리당 바인딩 100개 제한이 있어 긴 목록은 이스케이프한 리터럴로 인라인한다.
          const lits = f.val.map((v) => `'${String(encode(meta, col, v)).replace(/'/g, "''")}'`);
          clauses.push(`${col} IN (${lits.join(",")})`);
        } else {
          clauses.push(`${col} IN (${f.val.map(() => "?").join(",")})`);
          params.push(...f.val.map((v) => encode(meta, col, v)));
        }
        break;
      }
      case "is":
        if (f.val === null) clauses.push(`${col} IS NULL`);
        else clauses.push(`${col} IS ${f.val ? "1" : "0"}`);
        break;
      case "notnull":
        clauses.push(`${col} IS NOT NULL`);
        break;
      case "notlike":
        clauses.push(`(${col} IS NULL OR ${col} NOT LIKE ? ESCAPE '\\')`);
        params.push(f.val);
        break;
    }
  }

  return { sql: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "", params };
}

function parseSelect(select: string | undefined): string {
  const items = splitTopLevel(select && select.trim() ? select : "*");
  const cols = items.map((item) => (item === "*" ? "*" : ident(item)));
  return cols.length ? cols.join(", ") : "*";
}

function toError(err: unknown): { message: string; code?: string } {
  const message = err instanceof Error ? err.message : String(err);
  let code: string | undefined;
  if (/UNIQUE constraint failed/i.test(message)) code = "23505";
  else if (/FOREIGN KEY constraint failed/i.test(message)) code = "23503";
  else if (/NOT NULL constraint failed/i.test(message)) code = "23502";
  else if (/CHECK constraint failed/i.test(message)) code = "23514";
  return { message, code };
}

function fail<T>(err: unknown): QueryResult<T> {
  return { data: null, error: toError(err), count: null };
}

function shape(spec: QuerySpec, rows: Row[], count: number | null): QueryResult {
  if (spec.single === "single") {
    if (rows.length !== 1) {
      return {
        data: null,
        error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
        count,
      };
    }
    return { data: rows[0], error: null, count };
  }
  if (spec.single === "maybe") {
    if (rows.length > 1) {
      return {
        data: null,
        error: { message: "JSON object requested, multiple rows returned", code: "PGRST116" },
        count,
      };
    }
    return { data: rows[0] ?? null, error: null, count };
  }
  return { data: rows, error: null, count };
}

/** RETURNING * 결과에서 select()에 지정한 열만 남긴다(해시 같은 열이 응답에 섞이지 않게). */
function project(spec: QuerySpec, rows: Row[]): Row[] {
  const cols = parseSelect(spec.select);
  if (cols === "*") return rows;
  const names = cols.split(", ");
  return rows.map((r) => Object.fromEntries(names.map((n) => [n, r[n]])));
}

export async function executeD1(db: D1Like, spec: QuerySpec): Promise<QueryResult> {
  try {
    const table = ident(spec.table);
    const meta = metaOf(table);

    if (spec.action === "select") {
      const columns = parseSelect(spec.select);
      const where = buildWhere(meta, spec.filters);
      if (spec.head) {
        const c = await db
          .prepare(`SELECT COUNT(*) AS c FROM ${table}${where.sql}`)
          .bind(...where.params)
          .all<{ c: number }>();
        return { data: null, error: null, count: c.results[0]?.c ?? 0 };
      }
      let sql = `SELECT ${columns} FROM ${table}${where.sql}`;
      if (spec.orders.length) {
        sql += ` ORDER BY ${spec.orders.map((o) => `${ident(o.col)} ${o.asc ? "ASC" : "DESC"}`).join(", ")}`;
      }
      const params = [...where.params];
      if (spec.range) {
        sql += " LIMIT ? OFFSET ?";
        params.push(spec.range[1] - spec.range[0] + 1, spec.range[0]);
      } else if (typeof spec.limit === "number") {
        sql += " LIMIT ?";
        params.push(spec.limit);
      }
      const res = await db.prepare(sql).bind(...params).all<Row>();
      const rows = res.results.map((r) => decodeRow(meta, r));

      let count: number | null = null;
      if (spec.count) {
        const c = await db
          .prepare(`SELECT COUNT(*) AS c FROM ${table}${where.sql}`)
          .bind(...where.params)
          .all<{ c: number }>();
        count = c.results[0]?.c ?? 0;
      }
      return shape(spec, rows, count);
    }

    if (spec.action === "insert" || spec.action === "upsert") {
      const list = Array.isArray(spec.values) ? spec.values : spec.values ? [spec.values] : [];
      if (list.length === 0) return { data: [], error: null, count: null };
      const statements = list.map((row) => {
        const cols = Object.keys(row).filter((c) => row[c] !== undefined).map(ident);
        let sql: string;
        if (cols.length === 0) {
          sql = `INSERT INTO ${table} DEFAULT VALUES`;
        } else {
          sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
        }
        if (spec.action === "upsert") {
          const target = ident(spec.onConflict ?? meta.pk);
          const updates = cols.filter((c) => c !== target);
          sql += updates.length
            ? ` ON CONFLICT(${target}) DO UPDATE SET ${updates.map((c) => `${c} = excluded.${c}`).join(", ")}`
            : ` ON CONFLICT(${target}) DO NOTHING`;
        }
        sql += " RETURNING *";
        return db.prepare(sql).bind(...cols.map((c) => encode(meta, c, row[c])));
      });
      const results = await db.batch(statements);
      const rows = results.flatMap((r) => r.results as Row[]).map((r) => decodeRow(meta, r));
      if (!spec.returning) return { data: null, error: null, count: null };
      return shape(spec, project(spec, rows), null);
    }

    if (spec.action === "update") {
      const values = (spec.values ?? {}) as Row;
      const cols = Object.keys(values).filter((c) => values[c] !== undefined).map(ident);
      if (cols.length === 0) return { data: spec.returning ? [] : null, error: null, count: null };
      const where = buildWhere(meta, spec.filters);
      const sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}${where.sql}${spec.returning ? " RETURNING *" : ""}`;
      const res = await db
        .prepare(sql)
        .bind(...cols.map((c) => encode(meta, c, values[c])), ...where.params)
        .all<Row>();
      if (!spec.returning) return { data: null, error: null, count: null };
      const rows = res.results.map((r) => decodeRow(meta, r));
      return shape(spec, project(spec, rows), null);
    }

    if (spec.action === "delete") {
      const where = buildWhere(meta, spec.filters);
      const res = await db
        .prepare(`DELETE FROM ${table}${where.sql}${spec.returning || spec.count ? " RETURNING " + (spec.returning ? "*" : meta.pk) : ""}`)
        .bind(...where.params)
        .all<Row>();
      const deleted = spec.count ? res.results.length : null;
      if (!spec.returning) return { data: null, error: null, count: deleted };
      return shape(spec, project(spec, res.results.map((r) => decodeRow(meta, r))), deleted);
    }

    return fail(new Error(`지원하지 않는 동작: ${spec.action}`));
  } catch (err) {
    return fail(err);
  }
}
