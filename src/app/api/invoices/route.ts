import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { normalizeTextKey } from "@/lib/gemini";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month")?.trim() || "";
  const supplier = searchParams.get("supplier")?.trim() || "";
  const category = searchParams.get("category")?.trim() || "";
  const status = searchParams.get("status")?.trim() || "";
  const search = searchParams.get("search")?.trim() || "";

  const admin = createSupabaseAdminClient();
  let query = admin
    .from("invoices")
    .select(
      "id, email_id, attachment_id, supplier_name, supplier_normalized, invoice_number, invoice_date, due_date, subtotal_ht, tax_tva, total_ttc, currency, category, payment_status, summary, created_at, attachments(filename, mime_type), emails(subject, received_at)"
    )
    .eq("user_id", user.id)
    .order("invoice_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    query = query
      .gte("invoice_date", `${month}-01`)
      .lte("invoice_date", `${month}-${String(lastDay).padStart(2, "0")}`);
  }

  if (supplier) {
    query = query.ilike("supplier_normalized", `%${normalizeTextKey(supplier)}%`);
  }
  if (category && category !== "all") {
    query = query.eq("category", category);
  }
  if (status && status !== "all") {
    query = query.eq("payment_status", status);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const searchNorm = search ? normalizeTextKey(search) : "";

  const formatted = (data ?? [])
    .map((row) => {
      const att = Array.isArray(row.attachments)
        ? row.attachments[0]
        : row.attachments;
      const em = Array.isArray(row.emails) ? row.emails[0] : row.emails;
      return {
        id: row.id,
        email_id: row.email_id,
        attachment_id: row.attachment_id,
        supplier_name: row.supplier_name,
        supplier_normalized: row.supplier_normalized,
        invoice_number: row.invoice_number,
        invoice_date: row.invoice_date,
        due_date: row.due_date,
        subtotal_ht: row.subtotal_ht !== null ? Number(row.subtotal_ht) : null,
        tax_tva: row.tax_tva !== null ? Number(row.tax_tva) : null,
        total_ttc: row.total_ttc !== null ? Number(row.total_ttc) : null,
        currency: row.currency,
        category: row.category,
        payment_status: row.payment_status,
        summary: row.summary,
        created_at: row.created_at,
        filename: att?.filename ?? null,
        mime_type: att?.mime_type ?? null,
        email_subject: em?.subject ?? null,
        received_at: em?.received_at ?? null,
      };
    })
    .filter((inv) => {
      if (!searchNorm) return true;
      const haystack = normalizeTextKey(
        `${inv.supplier_name} ${inv.invoice_number ?? ""} ${inv.summary ?? ""} ${inv.category} ${inv.filename ?? ""}`
      );
      return haystack.includes(searchNorm);
    });

  let totalTtc = 0;
  let totalHt = 0;
  const supplierMap = new Map<string, { supplier: string; totalTtc: number; totalHt: number; count: number }>();

  for (const inv of formatted) {
    const ttc = inv.total_ttc ?? 0;
    const ht = inv.subtotal_ht ?? 0;
    totalTtc += ttc;
    totalHt += ht;

    const current = supplierMap.get(inv.supplier_name) ?? {
      supplier: inv.supplier_name,
      totalTtc: 0,
      totalHt: 0,
      count: 0,
    };
    current.totalTtc += ttc;
    current.totalHt += ht;
    current.count += 1;
    supplierMap.set(inv.supplier_name, current);
  }

  const bySupplier = Array.from(supplierMap.values())
    .map((s) => ({
      ...s,
      totalTtc: Number(s.totalTtc.toFixed(2)),
      totalHt: Number(s.totalHt.toFixed(2)),
    }))
    .sort((a, b) => b.totalTtc - a.totalTtc);

  return NextResponse.json({
    invoices: formatted,
    kpis: {
      totalTtc: Number(totalTtc.toFixed(2)),
      totalHt: Number(totalHt.toFixed(2)),
      invoiceCount: formatted.length,
      topSupplier: bySupplier[0]?.supplier ?? null,
    },
    bySupplier,
  });
}
