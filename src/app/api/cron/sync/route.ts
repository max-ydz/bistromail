import { NextResponse } from "next/server";
import { syncUserMailbox } from "@/lib/indexer";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization");

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  const { data: connections, error } = await admin
    .from("user_connections")
    .select("user_id, email")
    .eq("needs_reconnect", false);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const results: Array<{
    userId: string;
    email: string;
    processed?: number;
    remaining?: number;
    error?: string;
  }> = [];

  for (const conn of connections ?? []) {
    try {
      const res = await syncUserMailbox(conn.user_id as string, {
        batchSize: 10,
      });
      results.push({
        userId: conn.user_id as string,
        email: conn.email as string,
        processed: res.processed,
        remaining: res.remaining,
      });
    } catch (err) {
      results.push({
        userId: conn.user_id as string,
        email: conn.email as string,
        error: err instanceof Error ? err.message : "Erreur inconnue",
      });
    }
  }

  return NextResponse.json({ ok: true, results });
}
