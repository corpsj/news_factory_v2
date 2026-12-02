import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { generateApiKey } from "@/lib/api/keys";
import bcrypt from "bcryptjs";

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const supabase = await getDb();

    const { data: existingClient, error: existingError } = await supabase
      .from("clients")
      .select("id")
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle();

    if (existingError) {
      return NextResponse.json({ error: existingError.message }, { status: 500 });
    }

    if (!existingClient) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 });
    }

    const apiKey = generateApiKey();
    const apiKeyHash = await bcrypt.hash(apiKey, 12);
    const apiKeyPrefix = apiKey.slice(0, 12);
    const apiKeyLast4 = apiKey.slice(-4);

    const { error } = await supabase
      .from("clients")
      .update({
        api_key_hash: apiKeyHash,
        api_key_prefix: apiKeyPrefix,
        api_key_last4: apiKeyLast4,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .is("deleted_at", null);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ api_key: apiKey, api_key_last4: apiKeyLast4 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
