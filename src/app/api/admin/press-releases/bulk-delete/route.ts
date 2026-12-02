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
      // 기사는 ON DELETE CASCADE로 함께 지워진다(D1은 외래키를 강제한다).
      let deleteQuery = supabase.from("press_releases").delete({ count: "exact" });
      if (status) {
        deleteQuery = deleteQuery.eq("status", status);
      } else {
        deleteQuery = deleteQuery.neq("id", "");
      }
      const { count, error: deleteError } = await deleteQuery;
      if (deleteError) {
        return NextResponse.json({ error: deleteError.message }, { status: 500 });
      }
      const prIds = { length: count ?? 0 };

      return NextResponse.json({ success: true, deleted: prIds.length });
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
