import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { ids, all, category, source } = body as {
      ids?: string[];
      all?: boolean;
      category?: string;
      source?: string;
    };

    if (!all && (!ids || ids.length === 0)) {
      return NextResponse.json({ error: "ids or all required" }, { status: 400 });
    }

    const supabase = await getDb();

    if (all) {
      let countQuery = supabase.from("articles").select("id", { count: "exact", head: true });
      if (category) countQuery = countQuery.eq("category", category);
      if (source) countQuery = countQuery.eq("source", source);
      const { count } = await countQuery;

      let deleteQuery = supabase.from("articles").delete();
      if (category) deleteQuery = deleteQuery.eq("category", category);
      if (source) deleteQuery = deleteQuery.eq("source", source);

      if (!category && !source) {
        deleteQuery = deleteQuery.gte("created_at", "1970-01-01");
      }

      const { error } = await deleteQuery;

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      return NextResponse.json({ success: true, deleted: count ?? 0 });
    }

    const { error } = await supabase
      .from("articles")
      .delete()
      .in("id", ids!);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, deleted: ids!.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
