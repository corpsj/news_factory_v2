// export/data.sql 을 D1에 나눠서 넣는 재개 가능한 가져오기 스크립트.
//
//   node scripts/import-d1.mjs <export폴더> [--remote] [--budget 90000] [--log-days 7] [--plan]
//
// 무료 플랜은 하루 쓰기 10만 행(인덱스 항목 포함)이라 한 번에 다 넣을 수 없다.
// - 최신 보도자료부터(그 기사와 함께) 넣고, 진행 상태를 <export폴더>/import-state.json 에 저장한다.
// - 하루 예산(--budget, 기본 85,000행)을 넘기거나 한도 오류가 나면 멈춘다. 다음 날 같은 명령을 다시 실행하면 이어서 진행한다.
// - 모든 INSERT는 INSERT OR IGNORE 로 바뀌어 있어 여러 번 실행해도 안전하다.
// - crawl_logs는 최근 --log-days 일(기본 7, 0이면 제외, all이면 전부)만 옮긴다. 오래된 수집 로그는 앱이 쓰지 않는다.
// - --plan 은 아무것도 쓰지 않고 남은 예상 쓰기 수와 일수만 출력한다.
// - 보조 인덱스를 나중에 만드는 방식은 쓰지 않는다: 측정 결과 인덱스 생성도 행당 1쓰기라 총량이 같다.
//   대신 migrations/0003 으로 앱이 쓰지 않는 인덱스를 아예 없앴다(삭제 비용 0).
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--") && !/^\d+$|^all$/.test(a));
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
if (!dir) {
  console.error("사용법: node scripts/import-d1.mjs <export폴더> [--remote] [--budget 85000] [--log-days 30]");
  process.exit(1);
}
const remote = args.includes("--remote");
const budget = Number(flag("--budget", "90000"));
const logDays = flag("--log-days", "7");
const DB = "news-factory";
// 행 하나당 기록 수(= 테이블 1 + 기본키 자동 인덱스 1 + 나머지 인덱스). 0003 마이그레이션 이후 기준.
// press_releases: origin_id 고유 + published_at, articles: press_release_id 고유 + (status, created_at), crawl_logs: 인덱스 2개.
const WRITES = { clients: 4, press_releases: 4, articles: 4, crawl_logs: 4, crawl_settings: 1, delivery_logs: 4 };
const PLAN_ONLY = args.includes("--plan");
const MAX_STATEMENTS = 300;
const MAX_BYTES = 3_000_000;

// 따옴표 안의 ; 와 줄바꿈을 건드리지 않고 문장 단위로 자른다.
function splitStatements(sql) {
  const out = [];
  let start = 0;
  let inStr = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'") inStr = !inStr; // '' 는 두 번 토글되어 그대로 문자열 안에 남는다
    else if (c === ";" && !inStr) {
      const s = sql.slice(start, i + 1).trim();
      if (s) out.push(s);
      start = i + 1;
    }
  }
  return out;
}

// VALUES ( 뒤의 값 목록에서 앞쪽 n개를 문자열로 읽는다(NULL/숫자/문자열, || 이어붙임 지원).
function leadingValues(stmt, n) {
  let i = stmt.indexOf("VALUES (") + 8;
  const vals = [];
  while (vals.length < n) {
    let val = "";
    let isNull = false;
    for (;;) {
      while (stmt[i] === " ") i++;
      if (stmt[i] === "'") {
        i++;
        for (;;) {
          if (stmt[i] === "'" && stmt[i + 1] === "'") {
            val += "'";
            i += 2;
          } else if (stmt[i] === "'") {
            i++;
            break;
          } else val += stmt[i++];
        }
      } else {
        const m = /^[^,)|\s]+/.exec(stmt.slice(i, i + 40));
        const raw = m ? m[0] : "";
        i += raw.length;
        if (raw === "NULL") isNull = true;
        else val += raw;
      }
      while (stmt[i] === " ") i++;
      if (stmt[i] === "|" && stmt[i + 1] === "|") {
        i += 2;
        continue;
      }
      break;
    }
    vals.push(isNull ? null : val);
    if (stmt[i] === ",") i++;
    else break;
  }
  return vals;
}

function plan() {
  const sql = readFileSync(join(dir, "data.sql"), "utf8");
  const stmts = splitStatements(sql);
  const clients = [];
  const settings = [];
  const prs = []; // { id, at, stmt }
  const articlesByPr = new Map();
  const logs = []; // { at, stmt }
  const others = [];
  for (const raw of stmts) {
    if (raw.startsWith("PRAGMA")) continue;
    const table = /^INSERT(?: OR \w+)? INTO (\w+)/.exec(raw)?.[1];
    const stmt = raw.replace(/^INSERT INTO/, "INSERT OR IGNORE INTO");
    if (table === "clients") clients.push({ table, stmt });
    else if (table === "crawl_settings") settings.push({ table, stmt: raw });
    else if (table === "press_releases") {
      const v = leadingValues(raw, 9);
      prs.push({ id: v[0], at: v[8] ?? "", table, stmt });
    } else if (table === "articles") {
      const v = leadingValues(raw, 2);
      // 크롤러가 같은 보도자료를 먼저 넣어 이쪽이 무시된 경우 외래키 오류가 나지 않도록, 보도자료가 있을 때만 넣는다.
      const guarded = stmt
        .replace(" VALUES (", " SELECT ")
        .replace(/\);\s*$/, ` WHERE EXISTS (SELECT 1 FROM press_releases WHERE id = '${v[1]}');`);
      articlesByPr.set(v[1], { table, stmt: guarded });
    } else if (table === "crawl_logs") {
      const v = leadingValues(raw, 8);
      logs.push({ at: v[7] ?? "", table, stmt });
    } else others.push({ table, stmt });
  }
  prs.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const ordered = [...clients, ...settings, ...others];
  for (const pr of prs) {
    ordered.push(pr);
    const a = articlesByPr.get(pr.id);
    if (a) {
      ordered.push(a);
      articlesByPr.delete(pr.id);
    }
  }
  if (articlesByPr.size > 0) console.warn(`경고: 보도자료가 없는 기사 ${articlesByPr.size}건은 건너뜁니다.`);
  if (logDays !== "0") {
    const cutoff = logDays === "all" ? "" : new Date(Date.now() - Number(logDays) * 86400_000).toISOString();
    logs.sort((a, b) => (a.at < b.at ? 1 : -1));
    for (const l of logs) if (l.at >= cutoff) ordered.push(l);
  }
  return ordered;
}

function chunks(items) {
  const out = [];
  let cur = [];
  let bytes = 0;
  for (const it of items) {
    if (cur.length >= MAX_STATEMENTS || (cur.length > 0 && bytes + it.stmt.length > MAX_BYTES)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(it);
    bytes += it.stmt.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

const statePath = join(dir, "import-state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { doneChunks: 0, rows: 0 };
const all = chunks(plan());
const tmp = join(dir, "chunk.sql");
const costOf = (c) => c.reduce((s, it) => s + (WRITES[it.table] ?? 4), 0);
const remainingCost = () => all.slice(state.doneChunks).reduce((s, c) => s + costOf(c), 0);
const report = () => {
  const left = remainingCost();
  const days = left === 0 ? 0 : Math.ceil(left / budget);
  console.log(`남은 묶음 ${all.length - state.doneChunks}개, 예상 쓰기 약 ${left.toLocaleString()}행 → 하루 예산 ${budget.toLocaleString()}행 기준 ${days}일.`);
};
console.log(`전체 ${all.length}개 묶음 중 ${state.doneChunks}개 완료.`);
if (PLAN_ONLY) {
  report();
  process.exit(0);
}

let used = 0;
let stopped = "";
for (let n = state.doneChunks; n < all.length; n++) {
  const chunk = all[n];
  const cost = chunk.reduce((s, it) => s + (WRITES[it.table] ?? 4), 0);
  if (used + cost > budget) {
    stopped = "오늘 예산에 도달했습니다";
    break;
  }
  writeFileSync(tmp, "PRAGMA defer_foreign_keys = on;\n" + chunk.map((c) => c.stmt).join("\n") + "\n");
  const r = spawnSync(
    "npx",
    ["wrangler", "d1", "execute", DB, remote ? "--remote" : "--local", "--yes", "--file", tmp],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) {
    const text = `${r.stdout}\n${r.stderr}`;
    stopped = /limit|quota|exceeded|too many/i.test(text) ? "D1 일일 쓰기 한도에 도달했습니다" : `오류로 멈춤: ${text.slice(-400)}`;
    break;
  }
  used += cost;
  state.doneChunks = n + 1;
  state.rows += chunk.length;
  writeFileSync(statePath, JSON.stringify(state));
  if ((n + 1) % 10 === 0 || n + 1 === all.length) console.log(`  ${n + 1}/${all.length} 묶음 (이번 실행 약 ${used}행 기록)`);
}
if (existsSync(tmp)) rmSync(tmp);
if (state.doneChunks >= all.length) console.log("가져오기 완료.");
else console.log(`${stopped}. ${state.doneChunks}/${all.length} 묶음까지 완료 — 내일 같은 명령을 다시 실행하면 이어서 진행합니다.`);
if (state.doneChunks < all.length) report();
