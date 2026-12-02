import { beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/lib/db";
import { makeD1 } from "./helpers";

let db: Db;

const pr = (n: number, extra: Record<string, unknown> = {}) => ({
  origin_id: `site-${n}`,
  source: "광주시청",
  title: `제목 ${n}`,
  content: "<p>본문</p>",
  link: `https://example.go.kr/${n}`,
  images: [`/media/site/2026-12/site-${n}/0.webp`],
  published_at: "2026-12-01",
  ...extra,
});

beforeEach(async () => {
  db = createDb(await makeD1());
});

describe("D1 질의 어댑터", () => {
  it("기본값(uuid·시각·JSON)을 채우고 JSON 열을 배열로 되돌린다", async () => {
    const { data, error } = await db.from("press_releases").insert(pr(1)).select("*").single();
    expect(error).toBeNull();
    expect(data.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(data.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    expect(data.images).toEqual(["/media/site/2026-12/site-1/0.webp"]);
    expect(data.attachments).toEqual([]);
    expect(data.status).toBe("collected");
  });

  it("origin_id 중복은 23505 오류로 돌려준다", async () => {
    await db.from("press_releases").insert(pr(1));
    const { error } = await db.from("press_releases").insert(pr(1));
    expect(error?.code).toBe("23505");
  });

  it("maybeSingle/single, eq, in, order, range, 정확한 count를 지원한다", async () => {
    for (let i = 1; i <= 5; i++) await db.from("press_releases").insert(pr(i, { published_at: `2026-12-0${i}` }));

    const none = await db.from("press_releases").select("id").eq("origin_id", "nope").maybeSingle();
    expect(none).toMatchObject({ data: null, error: null });

    const page = await db
      .from("press_releases")
      .select("origin_id", { count: "exact" })
      .in("status", ["collected", "embedded"])
      .order("published_at", { ascending: false })
      .range(1, 2);
    expect(page.count).toBe(5);
    expect(page.data!.map((r) => r.origin_id)).toEqual(["site-4", "site-3"]);

    const head = await db.from("press_releases").select("id", { count: "exact", head: true }).eq("source", "광주시청");
    expect(head).toMatchObject({ data: null, count: 5 });
  });

  it("불리언·NULL 필터와 not like를 처리한다", async () => {
    await db.from("clients").insert({ name: "A", api_key_hash: "h1", api_key_prefix: "nf_live_aaaa", is_active: true });
    await db.from("clients").insert({ name: "B", api_key_hash: "h2", is_active: false });
    await db.from("clients").insert({ name: "C", api_key_hash: "h3", deleted_at: "2026-12-01T00:00:00.000Z" });

    const active = await db.from("clients").select("name,is_active").eq("is_active", true).is("deleted_at", null);
    expect(active.data).toEqual([{ name: "A", is_active: true }]);

    const legacy = await db.from("clients").select("name").is("api_key_prefix", null).order("name");
    expect(legacy.data!.map((r) => r.name)).toEqual(["B", "C"]);

    await db.from("crawl_logs").insert({ site_name: "pipeline:crawl", site_url: "", status: "success" });
    await db.from("crawl_logs").insert({ site_name: "광주시청", site_url: "u", status: "success" });
    const logs = await db.from("crawl_logs").select("site_name").not("site_name", "like", "pipeline:%");
    expect(logs.data).toEqual([{ site_name: "광주시청" }]);
  });

  it("or(ilike) 키워드 검색", async () => {
    const { data: p } = await db.from("press_releases").insert(pr(1)).select("id").single();
    await db.from("articles").insert({ press_release_id: p.id, title: "청년 창업 지원", body: "내용", category: "press_release", source: "광주시청", source_url: "u" });
    await db.from("articles").insert({ press_release_id: p.id, title: "다른 글", body: "무관", category: "press_release", source: "광주시청", source_url: "u" });
    const r = await db.from("articles").select("title").or("title.ilike.%창업%,body.ilike.%창업%");
    expect(r.data).toEqual([{ title: "청년 창업 지원" }]);
  });

  it("긴 문자열 IN 목록(100개 초과)도 삭제할 수 있다", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 120; i++) {
      const { data } = await db.from("press_releases").insert(pr(i)).select("id").single();
      ids.push(data.id);
    }
    const del = await db.from("press_releases").delete({ count: "exact" }).in("id", ids);
    expect(del.error).toBeNull();
    expect(del.count).toBe(120);
  });

  it("보도자료를 지우면 기사도 함께 지워진다(ON DELETE CASCADE)", async () => {
    const { data: p } = await db.from("press_releases").insert(pr(1)).select("id").single();
    await db.from("articles").insert({ press_release_id: p.id, title: "t", body: "b", category: "press_release", source: "s", source_url: "u" });
    await db.from("press_releases").delete().eq("id", p.id);
    const left = await db.from("articles").select("id", { count: "exact", head: true });
    expect(left.count).toBe(0);
  });

  it("crawl_settings 시드가 배열로 읽힌다", async () => {
    const { data } = await db.from("crawl_settings").select("enabled_site_ids,schedule_hours").eq("id", 1).single();
    expect(data.schedule_hours).toEqual([6, 12, 18]);
    expect(data.enabled_site_ids).toHaveLength(27);
  });

  it("update는 지정 열만 바꾸고 returning을 지원한다", async () => {
    await db.from("clients").insert({ name: "A", api_key_hash: "h1" });
    const r = await db.from("clients").update({ is_active: false, request_count: 3 }).eq("name", "A").select("is_active,request_count").single();
    expect(r.data).toEqual({ is_active: false, request_count: 3 });
  });
});
