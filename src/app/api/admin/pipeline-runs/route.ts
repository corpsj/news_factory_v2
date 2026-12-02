import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const since = searchParams.get("since");
  const expected = Number(searchParams.get("expected") ?? 0);

  if (!since) {
    return NextResponse.json({ error: "since parameter required" }, { status: 400 });
  }

  try {
    const supabase = await getDb();

    const { data: logs, error } = await supabase
      .from("crawl_logs")
      .select("site_name,site_url,status,articles_found,articles_new,error_message,started_at,completed_at")
      .gte("started_at", since)
      .order("started_at", { ascending: true });

    if (error) throw new Error(error.message);

    const siteMap = new Map<string, { site_name: string }>();
    for (const log of (logs ?? []) as { site_name: string }[]) {
      siteMap.set(log.site_name, log);
    }
    const siteResults = Array.from(siteMap.values());
    // 사이트마다 작업이 끝나면 crawl_logs에 한 줄이 남는다. 요청한 사이트가 모두 기록되면 완료다.
    const isComplete = expected > 0 && siteResults.length >= expected;

    return NextResponse.json({ siteResults, stageResults: [], isComplete });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
