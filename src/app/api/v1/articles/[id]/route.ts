import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/cf/bindings";
import { absolutizeMedia } from "@/lib/crawl/images";
import { authenticateRequest, isAuthError } from "@/lib/api/auth";
import { checkRateLimit, getRateLimitHeaders } from "@/lib/api/rate-limit";
import { withCors, corsPreflightResponse } from "@/lib/api/cors";

export async function OPTIONS() {
  return corsPreflightResponse();
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return withCors(auth);

  const rateLimitResponse = checkRateLimit(auth.client.id);
  if (rateLimitResponse) return withCors(rateLimitResponse);

  const { id } = await params;

  if (!id) {
    return withCors(NextResponse.json({ error: "Missing article id" }, { status: 400 }));
  }

  const supabase = await getDb();

  const { data, error } = await supabase
    .from("articles")
    .select("id, title, subtitle, body, category, source, source_url, images, created_at")
    .eq("id", id)
    .single();

  if (error || !data) {
    return withCors(NextResponse.json({ error: "Article not found" }, { status: 404 }));
  }

  const mediaBase = (await getEnv()).PUBLIC_BASE_URL || new URL(request.url).origin;
  const article = {
    id: data.id,
    title: data.title,
    summary: data.subtitle,
    content: data.body,
    category: data.category,
    source: data.source,
    source_url: data.source_url,
    images: absolutizeMedia(data.images, mediaBase),
    published_at: data.created_at,
    processed_at: data.created_at,
  };

  const response = NextResponse.json({ article });

  for (const [key, value] of Object.entries(getRateLimitHeaders(auth.client.id))) {
    response.headers.set(key, value);
  }

  return withCors(response);
}
