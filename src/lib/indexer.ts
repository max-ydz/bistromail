import { getValidGmailClient } from "@/lib/auth";
import { getLookbackDays } from "@/lib/env";
import {
  embedText,
  extractAttachmentWithGemini,
  extractEmailInvoiceWithGemini,
  normalizeTextKey,
} from "@/lib/gemini";
import {
  downloadGmailAttachment,
  fetchGmailMessageDetails,
  listRecentGmailMessageIds,
  type ParsedGmailMessage,
} from "@/lib/gmail";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

export interface SyncBatchResult {
  processed: number;
  remaining: number;
  hasMore: boolean;
  totalNew: number;
}

export function chunkText(
  text: string,
  maxChars = 850,
  overlap = 120
): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let start = 0;

  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      const lastNewline = clean.lastIndexOf("\n", end);
      const lastSpace = clean.lastIndexOf(" ", end);
      const cutPoint = Math.max(lastNewline, lastSpace);
      if (cutPoint > start + Math.floor(maxChars * 0.5)) {
        end = cutPoint;
      }
    }
    const piece = clean.slice(start, end).trim();
    if (piece) {
      chunks.push(piece);
    }
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }

  return chunks;
}

function sanitizeFilename(filename: string): string {
  const base = filename
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base || "document";
}

function toSafeDate(value?: string | null, fallbackIso?: string): string | null {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  if (fallbackIso) {
    return fallbackIso.slice(0, 10);
  }
  return null;
}

async function storeChunks(params: {
  userId: string;
  emailId: string;
  attachmentId: string | null;
  sourceType: "email" | "attachment";
  text: string;
  metadata: Record<string, unknown>;
}) {
  const admin = createSupabaseAdminClient();
  const parts = chunkText(params.text);
  if (parts.length === 0) return;

  const rows = [];
  for (let i = 0; i < parts.length; i += 1) {
    const content = parts[i];
    let embedding: number[] | null = null;
    try {
      embedding = await embedText(content);
    } catch (err) {
      console.error("Erreur embedding chunk:", err);
    }

    rows.push({
      user_id: params.userId,
      email_id: params.emailId,
      attachment_id: params.attachmentId,
      source_type: params.sourceType,
      chunk_index: i,
      content,
      embedding,
      metadata: params.metadata,
    });
  }

  const { error } = await admin.from("document_chunks").insert(rows);
  if (error) {
    console.error("Erreur insertion document_chunks:", error.message);
  }
}

export async function ensureEmailCached(
  userId: string,
  parsed: ParsedGmailMessage
): Promise<string> {
  const admin = createSupabaseAdminClient();
  const { data: emailRow, error } = await admin
    .from("emails")
    .upsert(
      {
        user_id: userId,
        gmail_id: parsed.gmailId,
        thread_id: parsed.threadId,
        from_name: parsed.fromName,
        from_email: parsed.fromEmail,
        subject: parsed.subject,
        snippet: parsed.snippet,
        body_text: parsed.bodyText,
        received_at: parsed.receivedAt,
        has_attachments: parsed.attachments.length > 0,
        indexed_at: new Date().toISOString(),
      },
      { onConflict: "user_id,gmail_id" }
    )
    .select("id")
    .single();

  if (error || !emailRow) {
    throw new Error(error?.message ?? "Impossible de sauvegarder l'email.");
  }
  return emailRow.id as string;
}

async function saveInvoiceFromExtraction(params: {
  userId: string;
  emailId: string;
  attachmentId: string | null;
  receivedAt: string;
  extraction: Awaited<ReturnType<typeof extractAttachmentWithGemini>>;
}) {
  if (!params.extraction.is_invoice || !params.extraction.invoice) return null;
  const admin = createSupabaseAdminClient();

  if (params.attachmentId) {
    const { data: existingInv } = await admin
      .from("invoices")
      .select(
        "id, supplier_name, invoice_number, invoice_date, subtotal_ht, tax_tva, total_ttc, category, summary"
      )
      .eq("user_id", params.userId)
      .eq("attachment_id", params.attachmentId)
      .maybeSingle();

    if (existingInv) {
      return existingInv;
    }
  }

  const inv = params.extraction.invoice;
  const { data: invoiceRow, error: invError } = await admin
    .from("invoices")
    .insert({
      user_id: params.userId,
      email_id: params.emailId,
      attachment_id: params.attachmentId,
      supplier_name: inv.supplier_name,
      supplier_normalized: normalizeTextKey(inv.supplier_name),
      invoice_number: inv.invoice_number ?? null,
      invoice_date: toSafeDate(inv.invoice_date, params.receivedAt),
      due_date: inv.due_date ? toSafeDate(inv.due_date) : null,
      subtotal_ht: inv.subtotal_ht ?? null,
      tax_tva: inv.tax_tva ?? null,
      total_ttc: inv.total_ttc ?? null,
      currency: inv.currency || "EUR",
      category: inv.category || "Autre",
      payment_status: "a_verifier",
      summary: inv.summary ?? null,
    })
    .select(
      "id, supplier_name, invoice_number, invoice_date, subtotal_ht, tax_tva, total_ttc, category, summary"
    )
    .single();

  if (!invError && invoiceRow && inv.line_items.length > 0) {
    await admin.from("invoice_line_items").insert(
      inv.line_items.map((item) => ({
        user_id: params.userId,
        invoice_id: invoiceRow.id,
        description: item.description,
        product_normalized: normalizeTextKey(item.description),
        quantity: item.quantity ?? null,
        unit: item.unit ?? null,
        unit_price_ht: item.unit_price_ht ?? null,
        total_ht: item.total_ht ?? null,
        tax_rate: item.tax_rate ?? null,
      }))
    );
  }

  return invoiceRow ?? null;
}

export async function fetchAndExtractAttachment(params: {
  userId: string;
  emailId?: string | null;
  gmailId: string;
  gmailAttachmentId: string;
  filename: string;
  mimeType: string;
  subject?: string;
  fromName?: string;
  receivedAt?: string;
  focusQuestion?: string;
}) {
  const admin = createSupabaseAdminClient();
  let emailId = params.emailId ?? null;
  let subject = params.subject ?? "";
  let fromName = params.fromName ?? "";
  let receivedAt = params.receivedAt ?? new Date().toISOString();

  if (!emailId) {
    const { data: existingEmail } = await admin
      .from("emails")
      .select("id, subject, from_name, received_at")
      .eq("user_id", params.userId)
      .eq("gmail_id", params.gmailId)
      .maybeSingle();

    if (existingEmail) {
      emailId = existingEmail.id as string;
      subject = subject || (existingEmail.subject as string) || "(Sans objet)";
      fromName = fromName || (existingEmail.from_name as string) || "Expéditeur";
      receivedAt = (existingEmail.received_at as string) || receivedAt;
    } else {
      const { gmail } = await getValidGmailClient(params.userId);
      const parsed = await fetchGmailMessageDetails(gmail, params.gmailId);
      emailId = await ensureEmailCached(params.userId, parsed);
      subject = parsed.subject;
      fromName = parsed.fromName;
      receivedAt = parsed.receivedAt;
    }
  }

  const { data: existingAtt } = await admin
    .from("attachments")
    .select("id, filename, mime_type, storage_path, extracted_text, is_invoice, extraction_status")
    .eq("user_id", params.userId)
    .eq("email_id", emailId)
    .eq("gmail_attachment_id", params.gmailAttachmentId)
    .maybeSingle();

  if (
    existingAtt &&
    existingAtt.extraction_status === "done" &&
    existingAtt.extracted_text &&
    String(existingAtt.extracted_text).trim().length > 0
  ) {
    const { data: invRow } = await admin
      .from("invoices")
      .select(
        "id, supplier_name, invoice_number, invoice_date, subtotal_ht, tax_tva, total_ttc, category, summary"
      )
      .eq("user_id", params.userId)
      .eq("attachment_id", existingAtt.id)
      .maybeSingle();

    return {
      emailId,
      attachmentId: existingAtt.id as string,
      filename: existingAtt.filename as string,
      mimeType: existingAtt.mime_type as string,
      extractedText: existingAtt.extracted_text as string,
      isInvoice: Boolean(existingAtt.is_invoice),
      invoice: invRow ?? null,
    };
  }

  let buffer: Buffer | null = null;
  let storagePath = existingAtt?.storage_path as string | undefined;

  if (storagePath) {
    const { data: blob } = await admin.storage
      .from("attachments")
      .download(storagePath);
    if (blob) {
      buffer = Buffer.from(await blob.arrayBuffer());
    }
  }

  if (!buffer) {
    const { gmail } = await getValidGmailClient(params.userId);
    buffer = await downloadGmailAttachment(
      gmail,
      params.gmailId,
      params.gmailAttachmentId
    );
    const safeName = sanitizeFilename(params.filename);
    storagePath = `${params.userId}/${emailId}/${Date.now()}_${safeName}`;
    await admin.storage.from("attachments").upload(storagePath, buffer, {
      contentType: params.mimeType,
      upsert: true,
    });
  }

  const extraction = await extractAttachmentWithGemini(
    buffer,
    params.mimeType,
    params.filename,
    params.focusQuestion
  );

  let attachmentId: string;
  if (existingAtt) {
    await admin
      .from("attachments")
      .update({
        storage_path: storagePath,
        extracted_text: extraction.extracted_text,
        is_invoice: extraction.is_invoice,
        extraction_status: "done",
      })
      .eq("id", existingAtt.id);
    attachmentId = existingAtt.id as string;
  } else {
    const { data: insertedAtt, error: insErr } = await admin
      .from("attachments")
      .insert({
        user_id: params.userId,
        email_id: emailId,
        gmail_attachment_id: params.gmailAttachmentId,
        filename: params.filename,
        mime_type: params.mimeType,
        size_bytes: buffer.length,
        storage_path: storagePath,
        extracted_text: extraction.extracted_text,
        is_invoice: extraction.is_invoice,
        extraction_status: "done",
      })
      .select("id")
      .single();

    if (insErr || !insertedAtt) {
      throw new Error(insErr?.message ?? "Erreur enregistrement pièce jointe.");
    }
    attachmentId = insertedAtt.id as string;
  }

  const invoiceRow = await saveInvoiceFromExtraction({
    userId: params.userId,
    emailId,
    attachmentId,
    receivedAt,
    extraction,
  });

  if (extraction.extracted_text.trim()) {
    const { count } = await admin
      .from("document_chunks")
      .select("id", { count: "exact", head: true })
      .eq("attachment_id", attachmentId);

    if (!count || count === 0) {
      await storeChunks({
        userId: params.userId,
        emailId,
        attachmentId,
        sourceType: "attachment",
        text: `Pièce jointe : ${params.filename}\nEmail : ${subject} (${fromName})\n\n${extraction.extracted_text}`,
        metadata: {
          filename: params.filename,
          mime_type: params.mimeType,
          subject,
          from_name: fromName,
          received_at: receivedAt,
          is_invoice: extraction.is_invoice,
        },
      });
    }
  }

  return {
    emailId,
    attachmentId,
    filename: params.filename,
    mimeType: params.mimeType,
    extractedText: extraction.extracted_text,
    isInvoice: extraction.is_invoice,
    invoice: invoiceRow ?? extraction.invoice ?? null,
  };
}

async function retryErroredAttachments(userId: string, limit = 5) {
  const admin = createSupabaseAdminClient();
  const { data: errored } = await admin
    .from("attachments")
    .select(
      "id, email_id, gmail_attachment_id, filename, mime_type, emails(gmail_id, subject, from_name, received_at)"
    )
    .eq("user_id", userId)
    .eq("extraction_status", "error")
    .limit(limit);

  for (const att of errored ?? []) {
    const em = Array.isArray(att.emails) ? att.emails[0] : att.emails;
    if (!em?.gmail_id || !att.gmail_attachment_id) continue;
    try {
      await fetchAndExtractAttachment({
        userId,
        emailId: att.email_id as string,
        gmailId: em.gmail_id as string,
        gmailAttachmentId: att.gmail_attachment_id as string,
        filename: att.filename as string,
        mimeType: att.mime_type as string,
        subject: em.subject ?? undefined,
        fromName: em.from_name ?? undefined,
        receivedAt: em.received_at ?? undefined,
      });
    } catch (err) {
      console.error(`Échec retry pièce jointe ${att.filename}:`, err);
    }
  }
}

export async function syncUserMailbox(
  userId: string,
  options?: { batchSize?: number }
): Promise<SyncBatchResult> {
  const batchSize = options?.batchSize ?? 8;
  const admin = createSupabaseAdminClient();

  await retryErroredAttachments(userId, 5);

  const { gmail } = await getValidGmailClient(userId);
  const allGmailIds = await listRecentGmailMessageIds(
    gmail,
    getLookbackDays(),
    400
  );

  const { data: existingRows } = await admin
    .from("emails")
    .select("gmail_id")
    .eq("user_id", userId);

  const existingSet = new Set(
    (existingRows ?? []).map((row) => row.gmail_id as string)
  );
  const pendingIds = allGmailIds.filter((id) => !existingSet.has(id));
  const batchIds = pendingIds.slice(0, batchSize);

  let processed = 0;

  for (const gmailId of batchIds) {
    try {
      const parsed = await fetchGmailMessageDetails(gmail, gmailId);

      const { data: emailRow, error: emailError } = await admin
        .from("emails")
        .upsert(
          {
            user_id: userId,
            gmail_id: parsed.gmailId,
            thread_id: parsed.threadId,
            from_name: parsed.fromName,
            from_email: parsed.fromEmail,
            subject: parsed.subject,
            snippet: parsed.snippet,
            body_text: parsed.bodyText,
            received_at: parsed.receivedAt,
            has_attachments: parsed.attachments.length > 0,
            indexed_at: new Date().toISOString(),
          },
          { onConflict: "user_id,gmail_id" }
        )
        .select("id")
        .single();

      if (emailError || !emailRow) {
        console.error("Erreur sauvegarde email:", emailError?.message);
        continue;
      }

      const emailId = emailRow.id as string;
      const emailContextText = [
        `Objet : ${parsed.subject}`,
        `Expéditeur : ${parsed.fromName} <${parsed.fromEmail}>`,
        `Date : ${parsed.receivedAt.slice(0, 10)}`,
        "",
        parsed.bodyText,
      ].join("\n");

      await storeChunks({
        userId,
        emailId,
        attachmentId: null,
        sourceType: "email",
        text: emailContextText,
        metadata: {
          subject: parsed.subject,
          from_name: parsed.fromName,
          from_email: parsed.fromEmail,
          received_at: parsed.receivedAt,
        },
      });

      let attachmentProducedInvoice = false;

      for (const att of parsed.attachments) {
        if (att.sizeBytes > MAX_ATTACHMENT_BYTES) {
          continue;
        }

        const safeName = sanitizeFilename(att.filename);
        const storagePath = `${userId}/${emailId}/${Date.now()}_${safeName}`;
        let extractedText = "";
        let isInvoice = false;
        let extractionStatus: "done" | "error" = "done";

        try {
          const buffer = await downloadGmailAttachment(
            gmail,
            parsed.gmailId,
            att.gmailAttachmentId
          );

          const { error: uploadError } = await admin.storage
            .from("attachments")
            .upload(storagePath, buffer, {
              contentType: att.mimeType,
              upsert: true,
            });

          if (uploadError) {
            throw new Error(`Upload storage échoué : ${uploadError.message}`);
          }

          const extraction = await extractAttachmentWithGemini(
            buffer,
            att.mimeType,
            att.filename
          );

          extractedText = extraction.extracted_text;
          isInvoice = extraction.is_invoice;

          const { data: attRow, error: attError } = await admin
            .from("attachments")
            .insert({
              user_id: userId,
              email_id: emailId,
              gmail_attachment_id: att.gmailAttachmentId,
              filename: att.filename,
              mime_type: att.mimeType,
              size_bytes: buffer.length,
              storage_path: storagePath,
              extracted_text: extractedText,
              is_invoice: isInvoice,
              extraction_status: extractionStatus,
            })
            .select("id")
            .single();

          if (attError || !attRow) {
            throw new Error(attError?.message ?? "Erreur insertion pièce jointe");
          }

          const attachmentId = attRow.id as string;

          if (extractedText.trim()) {
            await storeChunks({
              userId,
              emailId,
              attachmentId,
              sourceType: "attachment",
              text: `Pièce jointe : ${att.filename}\nEmail : ${parsed.subject} (${parsed.fromName})\n\n${extractedText}`,
              metadata: {
                filename: att.filename,
                mime_type: att.mimeType,
                subject: parsed.subject,
                from_name: parsed.fromName,
                received_at: parsed.receivedAt,
                is_invoice: isInvoice,
              },
            });
          }

          if (isInvoice && extraction.invoice) {
            attachmentProducedInvoice = true;
            const inv = extraction.invoice;
            const { data: invoiceRow, error: invError } = await admin
              .from("invoices")
              .insert({
                user_id: userId,
                email_id: emailId,
                attachment_id: attachmentId,
                supplier_name: inv.supplier_name,
                supplier_normalized: normalizeTextKey(inv.supplier_name),
                invoice_number: inv.invoice_number ?? null,
                invoice_date: toSafeDate(inv.invoice_date, parsed.receivedAt),
                due_date: inv.due_date ? toSafeDate(inv.due_date) : null,
                subtotal_ht: inv.subtotal_ht ?? null,
                tax_tva: inv.tax_tva ?? null,
                total_ttc: inv.total_ttc ?? null,
                currency: inv.currency || "EUR",
                category: inv.category || "Autre",
                payment_status: "a_verifier",
                summary: inv.summary ?? null,
              })
              .select("id")
              .single();

            if (!invError && invoiceRow && inv.line_items.length > 0) {
              await admin.from("invoice_line_items").insert(
                inv.line_items.map((item) => ({
                  user_id: userId,
                  invoice_id: invoiceRow.id,
                  description: item.description,
                  product_normalized: normalizeTextKey(item.description),
                  quantity: item.quantity ?? null,
                  unit: item.unit ?? null,
                  unit_price_ht: item.unit_price_ht ?? null,
                  total_ht: item.total_ht ?? null,
                  tax_rate: item.tax_rate ?? null,
                }))
              );
            }
          }
        } catch (attErr) {
          extractionStatus = "error";
          console.error(`Erreur pièce jointe ${att.filename}:`, attErr);
          await admin.from("attachments").insert({
            user_id: userId,
            email_id: emailId,
            gmail_attachment_id: att.gmailAttachmentId,
            filename: att.filename,
            mime_type: att.mimeType,
            size_bytes: att.sizeBytes,
            storage_path: storagePath,
            extracted_text: null,
            is_invoice: false,
            extraction_status: extractionStatus,
          });
        }
      }

      if (!attachmentProducedInvoice && parsed.attachments.length === 0) {
        try {
          const emailInvoice = await extractEmailInvoiceWithGemini({
            subject: parsed.subject,
            fromName: parsed.fromName,
            receivedAt: parsed.receivedAt,
            bodyText: parsed.bodyText,
          });
          if (emailInvoice?.is_invoice && emailInvoice.invoice) {
            const inv = emailInvoice.invoice;
            const { data: invoiceRow } = await admin
              .from("invoices")
              .insert({
                user_id: userId,
                email_id: emailId,
                attachment_id: null,
                supplier_name: inv.supplier_name,
                supplier_normalized: normalizeTextKey(inv.supplier_name),
                invoice_number: inv.invoice_number ?? null,
                invoice_date: toSafeDate(inv.invoice_date, parsed.receivedAt),
                due_date: inv.due_date ? toSafeDate(inv.due_date) : null,
                subtotal_ht: inv.subtotal_ht ?? null,
                tax_tva: inv.tax_tva ?? null,
                total_ttc: inv.total_ttc ?? null,
                currency: inv.currency || "EUR",
                category: inv.category || "Autre",
                payment_status: "a_verifier",
                summary: inv.summary ?? null,
              })
              .select("id")
              .single();

            if (invoiceRow && inv.line_items.length > 0) {
              await admin.from("invoice_line_items").insert(
                inv.line_items.map((item) => ({
                  user_id: userId,
                  invoice_id: invoiceRow.id,
                  description: item.description,
                  product_normalized: normalizeTextKey(item.description),
                  quantity: item.quantity ?? null,
                  unit: item.unit ?? null,
                  unit_price_ht: item.unit_price_ht ?? null,
                  total_ht: item.total_ht ?? null,
                  tax_rate: item.tax_rate ?? null,
                }))
              );
            }
          }
        } catch (emailInvErr) {
          console.error("Erreur analyse facture corps email:", emailInvErr);
        }
      }

      processed += 1;
    } catch (msgErr) {
      console.error(`Erreur indexation message ${gmailId}:`, msgErr);
    }
  }

  await admin
    .from("user_connections")
    .update({
      last_sync_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId);

  const remaining = Math.max(0, pendingIds.length - batchIds.length);
  return {
    processed,
    remaining,
    hasMore: remaining > 0,
    totalNew: pendingIds.length,
  };
}
