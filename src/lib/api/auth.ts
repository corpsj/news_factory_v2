import { NextResponse } from "next/server";
import { getDb, type Db } from "@/lib/db";
import { verifyApiKey } from "@/lib/api/keys";

export interface AuthenticatedClient {
  id: string;
  name: string;
  is_active: boolean;
}

export interface AuthResult {
  client: AuthenticatedClient;
}

export async function authenticateRequest(
  request: Request,
  client?: Db,
): Promise<AuthResult | NextResponse> {
  const authHeader = request.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Missing or invalid Authorization header. Expected: Bearer {api_key}" },
      { status: 401 },
    );
  }

  const apiKey = authHeader.slice(7).trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "Empty API key" },
      { status: 401 },
    );
  }

  const supabase = client ?? (await getDb());
  const apiKeyPrefix = apiKey.slice(0, 12);

  const toRequestCount = (value: number | string | null | undefined) => {
    if (typeof value === "number") return value;
    if (typeof value === "string") {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  };

  // 질의 빌더는 await할 때만 실행되므로(Workers에서는 응답 후 미완료 작업이 끊기기도 한다) 결과를 기다린다.
  const trackUsage = async (targetClientId: string, requestCount: number) => {
    await supabase
      .from("clients")
      .update({
        last_used_at: new Date().toISOString(),
        request_count: requestCount + 1,
      })
      .eq("id", targetClientId);
  };

  const { data: prefixedClient, error: prefixedError } = await supabase
    .from("clients")
    .select("id, name, api_key_hash, is_active, request_count")
    .eq("api_key_prefix", apiKeyPrefix)
    .eq("is_active", true)
    .is("deleted_at", null)
    .maybeSingle();

  if (prefixedError) {
    console.error("Auth lookup error:", prefixedError.message);
    return NextResponse.json(
      { error: "Internal authentication error" },
      { status: 500 },
    );
  }

  if (prefixedClient) {
    const match = await verifyApiKey(apiKey, prefixedClient.api_key_hash);
    if (match) {
      await trackUsage(prefixedClient.id, toRequestCount(prefixedClient.request_count));
      return {
        client: {
          id: prefixedClient.id,
          name: prefixedClient.name,
          is_active: prefixedClient.is_active,
        },
      };
    }
  }

  const { data: clients, error } = await supabase
    .from("clients")
    .select("id, name, api_key_hash, is_active, request_count")
    .eq("is_active", true)
    .is("deleted_at", null)
    .is("api_key_prefix", null);

  if (error) {
    console.error("Auth lookup error:", error.message);
    return NextResponse.json(
      { error: "Internal authentication error" },
      { status: 500 },
    );
  }

  if (!clients || clients.length === 0) {
    return NextResponse.json(
      { error: "Invalid or inactive API key" },
      { status: 401 },
    );
  }

  for (const row of clients) {
    const match = await verifyApiKey(apiKey, row.api_key_hash);
    if (match) {
      await trackUsage(row.id, toRequestCount(row.request_count));
      return {
        client: {
          id: row.id,
          name: row.name,
          is_active: row.is_active,
        },
      };
    }
  }

  return NextResponse.json(
    { error: "Invalid or inactive API key" },
    { status: 401 },
  );
}

export function isAuthError(
  result: AuthResult | NextResponse,
): result is NextResponse {
  return result instanceof NextResponse;
}
