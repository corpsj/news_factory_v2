import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { ids, all, status } = body as {
      ids?: string[];
      all?: boolean;
      status?: string;
    };

    if (!all && (!ids || ids.length === 0)) {
      return NextResponse.json({ error: "ids or all required" }, { status: 400 });
    }

    const supabase = await getDb();

    if (all) {
      let prQuery = supabase.from("press_releases").select("id");
      if (status) {
        prQuery = prQuery.eq("status", status);
      }
      const { data: prRows, error: prFetchError } = await prQuery;
      if (prFetchError) {
        return NextResponse.json({ error: prFetchError.message }, { status: 500 });
      }

      const prIds = (prRows ?? []).map((r: { id: string }) => r.id);

      if (prIds.length > 0) {
        const { error: articlesError } = await supabase
          .from("articles")
          .delete()
          .in("press_release_id", prIds);

        if (articlesError) {
          return NextResponse.json({ error: articlesError.message }, { status: 500 });
        }

        let deleteQuery = supabase.from("press_releases").delete();
        if (status) {
          deleteQuery = deleteQuery.eq("status", status);
        }
        const { error: deleteError } = await deleteQuery;

        if (deleteError) {
          return NextResponse.json({ error: deleteError.message }, { status: 500 });
        }
      }

      return NextResponse.json({ success: true, deleted: prIds.length });
    }

    const { error: articlesError } = await supabase
      .from("articles")
      .delete()
      .in("press_release_id", ids!);

    if (articlesError) {
      return NextResponse.json({ error: articlesError.message }, { status: 500 });
    }

    const { error } = await supabase
      .from("press_releases")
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
