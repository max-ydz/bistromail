import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await context.params;
  const admin = createSupabaseAdminClient();

  const [{ data: email }, { data: attachments }, { data: invoices }] =
    await Promise.all([
      admin
        .from("emails")
        .select("id, subject, from_name, from_email, received_at, body_text, snippet")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle(),
      admin
        .from("attachments")
        .select("id, filename, mime_type, size_bytes, is_invoice, extracted_text")
        .eq("email_id", id)
        .eq("user_id", user.id)
        .order("created_at", { ascending: true }),
      admin
        .from("invoices")
        .select(
          "id, supplier_name, invoice_number, invoice_date, subtotal_ht, tax_tva, total_ttc, category, payment_status, summary"
        )
        .eq("email_id", id)
        .eq("user_id", user.id),
    ]);

  if (!email) {
    return NextResponse.json({ error: "Email introuvable" }, { status: 404 });
  }

  return NextResponse.json({
    email,
    attachments: attachments ?? [],
    invoices: invoices ?? [],
  });
}
