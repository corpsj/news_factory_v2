import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { generateApiKey } from "@/lib/api/keys";
import bcrypt from "bcryptjs";

export async function GET(request: Request) {
  try {
    const supabase = await getDb();

    const { data, error } = await supabase
      .from("clients")
      .select(
        "id, name, description, is_active, api_key_prefix, api_key_last4, last_used_at, request_count, created_at",
      )
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ clients: data ?? [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const name = body.name?.trim();
    const description = typeof body.description === "string" ? body.description.trim() : undefined;

    if (!name) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }

    const apiKey = generateApiKey();
    const apiKeyHash = await bcrypt.hash(apiKey, 12);
    const apiKeyPrefix = apiKey.slice(0, 12);
    const apiKeyLast4 = apiKey.slice(-4);

    const supabase = await getDb();

    const { data, error } = await supabase
      .from("clients")
      .insert({
        name,
        description: description || null,
        api_key_hash: apiKeyHash,
        api_key_prefix: apiKeyPrefix,
        api_key_last4: apiKeyLast4,
      })
      .select(
        "id, name, description, is_active, api_key_prefix, api_key_last4, last_used_at, request_count, created_at",
      )
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ...data, api_key: apiKey });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
