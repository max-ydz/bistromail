import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  const isDownload = searchParams.get("download") === "1";

  const admin = createSupabaseAdminClient();
  const { data: att, error } = await admin
    .from("attachments")
    .select("id, user_id, filename, mime_type, storage_path")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !att) {
    return NextResponse.json(
      { error: "Pièce jointe introuvable" },
      { status: 404 }
    );
  }

  const { data: blob, error: downloadError } = await admin.storage
    .from("attachments")
    .download(att.storage_path as string);

  if (downloadError || !blob) {
    return NextResponse.json(
      { error: "Impossible de télécharger le fichier" },
      { status: 500 }
    );
  }

  const buffer = Buffer.from(await blob.arrayBuffer());
  const safeName = String(att.filename ?? "document").replace(/["\r\n]/g, "");
  const disposition = isDownload ? "attachment" : "inline";

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": String(att.mime_type ?? "application/octet-stream"),
      "Content-Disposition": `${disposition}; filename="${safeName}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
}
