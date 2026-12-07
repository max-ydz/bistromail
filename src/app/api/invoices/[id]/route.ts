import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { normalizeTextKey } from "@/lib/gemini";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const PatchInvoiceSchema = z.object({
  payment_status: z.enum(["a_verifier", "payee", "impayee"]).optional(),
  supplier_name: z.string().trim().min(1).max(160).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  subtotal_ht: z.number().nullable().optional(),
  tax_tva: z.number().nullable().optional(),
  total_ttc: z.number().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await context.params;

  let body: z.infer<typeof PatchInvoiceSchema>;
  try {
    body = PatchInvoiceSchema.parse(await request.json());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Données invalides" },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = { ...body };
  if (body.supplier_name) {
    updates.supplier_normalized = normalizeTextKey(body.supplier_name);
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("invoices")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Facture introuvable" }, { status: 404 });
  }

  return NextResponse.json({ invoice: data });
}
