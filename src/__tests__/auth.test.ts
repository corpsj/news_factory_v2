import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/lib/db";
import { hashApiKey } from "@/lib/api/keys";
import { authenticateRequest, isAuthError } from "@/lib/api/auth";
import { hasCronBearer, signSession, verifySession } from "@/lib/auth/site-session";
import { makeD1 } from "./helpers";

describe("사이트 세션 쿠키", () => {
  it("서명이 맞고 만료 전이면 통과한다", async () => {
    const token = await signSession("secret", Date.now());
    expect(await verifySession("secret", token)).toBe(true);
  });
  it("비밀키가 다르거나 변조·만료·누락이면 거부한다", async () => {
    const token = await signSession("secret", Date.now());
    expect(await verifySession("other", token)).toBe(false);
    expect(await verifySession("secret", token.replace(/.$/, "0"))).toBe(false);
    expect(await verifySession("secret", "nf2_site_access_granted")).toBe(false);
    expect(await verifySession("secret", undefined)).toBe(false);
    expect(await verifySession(undefined, token)).toBe(false);
    const old = await signSession("secret", Date.now() - 31 * 24 * 3600 * 1000);
    expect(await verifySession("secret", old)).toBe(false);
  });
  it("Bearer 크론 시크릿을 검사한다", () => {
    const req = (h?: string) => new Request("https://x", { headers: h ? { authorization: h } : {} });
    expect(hasCronBearer(req("Bearer abc"), "abc")).toBe(true);
    expect(hasCronBearer(req("Bearer abd"), "abc")).toBe(false);
    expect(hasCronBearer(req(), "abc")).toBe(false);
    expect(hasCronBearer(req("Bearer "), undefined)).toBe(false);
  });
});

describe("클라이언트 API 키 인증(bcrypt 해시 유지)", () => {
  let db: Db;
  const key = "nf_live_" + "a".repeat(64);
  beforeEach(async () => {
    db = createDb(await makeD1());
    await db.from("clients").insert({
      name: "KJ_News",
      api_key_hash: await bcrypt.hash(key, 4),
      api_key_prefix: key.slice(0, 12),
      api_key_last4: key.slice(-4),
    });
  });
  const call = (k?: string) =>
    authenticateRequest(new Request("https://x", { headers: k ? { authorization: `Bearer ${k}` } : {} }), db);

  it("맞는 키는 통과하고 사용량이 기록된다", async () => {
    const res = await call(key);
    expect(isAuthError(res)).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    const row = await db.from("clients").select("request_count,last_used_at").single();
    expect(row.data.request_count).toBe(1);
    expect(row.data.last_used_at).toBeTruthy();
  });
  it("틀린 키·헤더 없음·비활성 클라이언트는 401", async () => {
    expect((await call("nf_live_" + "b".repeat(64)) as Response).status).toBe(401);
    expect((await call() as Response).status).toBe(401);
    await db.from("clients").update({ is_active: false }).eq("name", "KJ_News");
    expect((await call(key) as Response).status).toBe(401);
  });
  it("새 방식(sha256) 해시 키도 통과하고 틀린 키는 거부한다", async () => {
    await db.from("clients").update({ api_key_hash: await hashApiKey(key) }).eq("name", "KJ_News");
    expect(isAuthError(await call(key))).toBe(false);
    expect(((await call("nf_live_" + "c".repeat(64))) as Response).status).toBe(401);
  });
  it("prefix가 없는 이전 방식 키도 검증한다", async () => {
    await db.from("clients").update({ api_key_prefix: null }).eq("name", "KJ_News");
    expect(isAuthError(await call(key))).toBe(false);
  });
});
