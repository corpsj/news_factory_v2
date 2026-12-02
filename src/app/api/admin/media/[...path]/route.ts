import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cf/bindings";
import { hasCronBearer } from "@/lib/auth/site-session";

export const dynamic = "force-dynamic";

const MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED = /^image\/(webp|jpeg|png|gif)$/;

/** Actions·로컬 스크립트가 이미지를 R2에 올리는 API (Bearer CRON_SECRET 전용). 키 형식: `<사이트>/<연월>/<origin_id>/<번호>.<확장자>` */
export async function PUT(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const env = await getEnv();
  if (!hasCronBearer(request, env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const key = (await params).path.join("/");
  const type = request.headers.get("content-type") ?? "";
  if (!/^[\w.-]+(\/[\w.-]+){3}$/.test(key) || key.includes("..") || !ALLOWED.test(type)) {
    return NextResponse.json({ error: "Invalid key or content type" }, { status: 400 });
  }
  const body = await request.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > MAX_BYTES) {
    return NextResponse.json({ error: "Invalid size" }, { status: 400 });
  }
  await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } });
  return NextResponse.json({ ok: true, key });
}
