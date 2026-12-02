import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { authenticateRequest, isAuthError } from "@/lib/api/auth";
import { checkRateLimit, getRateLimitHeaders } from "@/lib/api/rate-limit";
import { withCors, corsPreflightResponse } from "@/lib/api/cors";

export async function OPTIONS() {
  return corsPreflightResponse();
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return withCors(auth);

  const rateLimitResponse = checkRateLimit(auth.client.id);
  if (rateLimitResponse) return withCors(rateLimitResponse);

  const supabase = await getDb();

  const { data, error } = await supabase
    .from("articles")
    .select("source")
    .not("source", "is", null);

  if (error) {
    return withCors(NextResponse.json({ error: error.message }, { status: 500 }));
  }

  const uniqueSources = [...new Set((data || []).map((row) => row.source))].sort();
  const regions = uniqueSources.map((name) => ({ code: name, name }));

  const response = NextResponse.json({ regions });

  for (const [key, value] of Object.entries(getRateLimitHeaders(auth.client.id))) {
    response.headers.set(key, value);
  }

  return withCors(response);
}
