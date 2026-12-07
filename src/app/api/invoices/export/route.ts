import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { normalizeTextKey } from "@/lib/gemini";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value).replace(/\r?\n/g, " ");
  if (str.includes(";") || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatFrenchNumber(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const num = Number(value);
  if (!Number.isFinite(num)) return "";
  return num.toFixed(2).replace(".", ",");
}

function formatStatusLabel(status: string | null): string {
  switch (status) {
    case "payee":
      return "Payée";
    case "impayee":
      return "Impayée";
    default:
      return "À vérifier";
  }
}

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

  const admin = createSupabaseAdminClient();
  let query = admin
    .from("invoices")
    .select(
      "invoice_date, supplier_name, invoice_number, category, subtotal_ht, tax_tva, total_ttc, payment_status, attachments(filename)"
    )
    .eq("user_id", user.id)
    .order("invoice_date", { ascending: true });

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

  const header = [
    "Date",
    "Fournisseur",
    "N° Facture",
    "Catégorie",
    "Montant HT",
    "TVA",
    "Montant TTC",
    "Statut",
    "Fichier",
  ].join(";");

  const lines = (data ?? []).map((row) => {
    const att = Array.isArray(row.attachments)
      ? row.attachments[0]
      : row.attachments;
    return [
      escapeCsvCell(row.invoice_date),
      escapeCsvCell(row.supplier_name),
      escapeCsvCell(row.invoice_number),
      escapeCsvCell(row.category),
      escapeCsvCell(formatFrenchNumber(row.subtotal_ht)),
      escapeCsvCell(formatFrenchNumber(row.tax_tva)),
      escapeCsvCell(formatFrenchNumber(row.total_ttc)),
      escapeCsvCell(formatStatusLabel(row.payment_status)),
      escapeCsvCell(att?.filename ?? "Email"),
    ].join(";");
  });

  const csvContent = `\uFEFF${[header, ...lines].join("\r\n")}`;
  const filename = month
    ? `bistromail-factures-${month}.csv`
    : "bistromail-factures.csv";

  return new NextResponse(csvContent, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
