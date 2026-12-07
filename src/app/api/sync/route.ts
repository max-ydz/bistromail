import { NextResponse } from "next/server";
import {
  getAuthenticatedUser,
  GmailReconnectRequiredError,
} from "@/lib/auth";
import { syncUserMailbox } from "@/lib/indexer";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  const [
    { data: conn },
    { count: emailCount },
    { count: invoiceCount },
    { count: attachmentCount },
  ] = await Promise.all([
    admin
      .from("user_connections")
      .select("last_sync_at, needs_reconnect, google_access_token, google_refresh_token")
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      .from("emails")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
    admin
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
    admin
      .from("attachments")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
  ]);

  const needsReconnect =
    !conn ||
    Boolean(conn.needs_reconnect) ||
    (!conn.google_access_token && !conn.google_refresh_token);

  return NextResponse.json({
    lastSyncAt: conn?.last_sync_at ?? null,
    needsReconnect,
    emailCount: emailCount ?? 0,
    invoiceCount: invoiceCount ?? 0,
    attachmentCount: attachmentCount ?? 0,
  });
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  let batchSize = 8;
  try {
    const body = (await request.json()) as { batchSize?: number };
    if (body?.batchSize && Number.isFinite(body.batchSize)) {
      batchSize = Math.min(Math.max(body.batchSize, 1), 15);
    }
  } catch {
    // Corps vide accepté
  }

  try {
    const result = await syncUserMailbox(user.id, { batchSize });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof GmailReconnectRequiredError) {
      return NextResponse.json(
        { error: err.message, reason: err.reason, needsReconnect: true },
        { status: 401 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Erreur lors de la synchronisation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
