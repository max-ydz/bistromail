import {
  getValidGmailClient,
  GmailReconnectRequiredError,
} from "@/lib/auth";
import {
  AGENT_MODEL,
  embedText,
  getGeminiClient,
  normalizeTextKey,
} from "@/lib/gemini";
import { searchGmailMessagesLive } from "@/lib/gmail";
import {
  ensureEmailCached,
  fetchAndExtractAttachment,
} from "@/lib/indexer";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { SourceReference } from "@/lib/types";

interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

const AGENT_TOOLS = [
  {
    type: "function" as const,
    name: "search_gmail_live",
    description:
      "Recherche EN DIRECT dans la boîte Gmail de l'utilisatrice sans attendre d'indexation préalable. Utilise la syntaxe Gmail (ex: 'facture', 'Metro', 'has:attachment', 'filename:pdf', '150', 'newer_than:30d'). Retourne les mails correspondants et la liste de leurs pièces jointes PDF/images.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Requête de recherche Gmail (ex: 'facture has:attachment', 'Metro', 'filename:pdf', '245'). Utilise '' pour les mails les plus récents.",
        },
        max_results: {
          type: "number",
          description: "Nombre maximal de mails à récupérer (défaut 10, max 20).",
        },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "read_gmail_attachment",
    description:
      "Télécharge et lit intégralement une pièce jointe PDF ou image (y compris PDF scanné ou photo) avec OCR Gemini pour en extraire TOUT le texte, tous les montants HT/TVA/TTC, le numéro de facture, la date et chaque ligne de produit.",
    parameters: {
      type: "object",
      properties: {
        gmail_id: {
          type: "string",
          description: "Identifiant Gmail du message (gmail_id retourné par search_gmail_live).",
        },
        gmail_attachment_id: {
          type: "string",
          description: "Identifiant de la pièce jointe retourné par search_gmail_live.",
        },
        filename: {
          type: "string",
          description: "Nom du fichier PDF ou image.",
        },
        mime_type: {
          type: "string",
          description: "Type MIME (ex: application/pdf, image/png, image/jpeg).",
        },
        email_id: {
          type: "string",
          description: "UUID email_id retourné par search_gmail_live (optionnel).",
        },
      },
      required: ["gmail_id", "gmail_attachment_id", "filename", "mime_type"],
    },
  },
  {
    type: "function" as const,
    name: "search_emails_and_documents",
    description:
      "Recherche sémantique et mots-clés dans tous les emails et pièces jointes PDF/images indexés. Utilise cet outil pour retrouver des échanges, devis, mentions de produits, conditions fournisseur, ou tout détail textuel.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Requête en français décrivant ce que l'on cherche (nom de fournisseur, produit, sujet, numéro de facture...).",
        },
        limit: {
          type: "number",
          description: "Nombre maximal d'extraits à retourner (défaut 8, max 15).",
        },
      },
      required: ["query"],
    },
  },
  {
    type: "function" as const,
    name: "query_invoices",
    description:
      "Interroge la table structurée des factures pour obtenir les montants exacts HT, TVA, TTC, la liste des factures et les totaux calculés sur une période ou un fournisseur.",
    parameters: {
      type: "object",
      properties: {
        supplier: {
          type: "string",
          description: "Filtre optionnel sur le nom du fournisseur (ex: Metro, Transgourmet).",
        },
        category: {
          type: "string",
          description:
            "Catégorie optionnelle : Boissons, Viande, Poisson, Primeur, Épicerie, Matériel, Énergie, Loyer, Services, Autre.",
        },
        payment_status: {
          type: "string",
          description: "Filtre statut : a_verifier, payee, impayee.",
        },
        date_from: {
          type: "string",
          description: "Date minimale YYYY-MM-DD (incluse).",
        },
        date_to: {
          type: "string",
          description: "Date maximale YYYY-MM-DD (incluse).",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "compare_product_prices",
    description:
      "Recherche les lignes de facture correspondant à un produit (ex: huile d'olive, saumon, café, fût bière) et les trie par date pour comparer l'évolution des prix unitaires HT chez les fournisseurs.",
    parameters: {
      type: "object",
      properties: {
        product_query: {
          type: "string",
          description: "Nom ou mot-clé du produit recherché.",
        },
        supplier: {
          type: "string",
          description: "Fournisseur optionnel pour restreindre la comparaison.",
        },
      },
      required: ["product_query"],
    },
  },
  {
    type: "function" as const,
    name: "get_supplier_summary",
    description:
      "Calcule les dépenses totales HT et TTC groupées par fournisseur sur un mois (YYYY-MM) ou une plage de dates.",
    parameters: {
      type: "object",
      properties: {
        month: {
          type: "string",
          description: "Mois au format YYYY-MM (optionnel).",
        },
        date_from: {
          type: "string",
          description: "Date début YYYY-MM-DD (optionnel).",
        },
        date_to: {
          type: "string",
          description: "Date fin YYYY-MM-DD (optionnel).",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "get_email_details",
    description:
      "Récupère le contenu complet d'un email et ses pièces jointes à partir de son email_id.",
    parameters: {
      type: "object",
      properties: {
        email_id: {
          type: "string",
          description: "UUID de l'email.",
        },
      },
      required: ["email_id"],
    },
  },
];

function buildSystemInstruction(): string {
  const today = new Date().toISOString().slice(0, 10);
  return `Tu es BistroMail, l'assistant personnel bienveillant et ultra-précis d'une gérante de restaurant en France.
Date du jour : ${today}.

Règles strictes :
1. Réponds toujours en français clair, chaleureux et direct (évite le jargon informatique).
2. RECHERCHE EN DIRECT DANS GMAIL EN PRIORITÉ : à chaque question sur un mail, un fournisseur, un montant ou une facture, appelle d'abord \`search_gmail_live\` avec des mots-clés ciblés (ex: \`facture\`, \`has:attachment\`, nom du fournisseur, ou \`""\` pour voir les derniers mails). Si une requête avec un mot précis ou un montant ne donne rien, relance \`search_gmail_live\` plus largement (ex: \`has:attachment filename:pdf\` ou \`facture\`) car le montant peut être uniquement à l'intérieur du PDF !
3. LECTURE OBLIGATOIRE DES PDF ET IMAGES : dès qu'un mail trouvé contient une pièce jointe PDF ou image pertinente, appelle IMMÉDIATEMENT \`read_gmail_attachment\` pour lire l'intégralité du document (y compris les montants spécifiques à l'intérieur du PDF). Ne dis jamais que tu ne peux pas lire un PDF.
4. IDENTIFICATION EXPLICITE DES FACTURES DANS TA RÉPONSE : dès que tu réponds à propos d'une facture (ou d'un montant trouvé dans une facture), nomme TOUJOURS clairement dans ta réponse de quelle facture il s'agit :
   - **Fournisseur**
   - **N° de facture** (si présent)
   - **Date de la facture**
   - **Montant HT / TVA / TTC** (en €)
   - **Fichier PDF** (et objet du mail)
   Précise aussi que l'utilisatrice peut cliquer sur la carte du document juste en dessous pour l'ouvrir.
5. Tu peux compléter avec \`query_invoices\`, \`get_supplier_summary\` ou \`compare_product_prices\` pour des bilans ou comparaisons sur plusieurs factures déjà enregistrées.
6. Appuie-toi UNIQUEMENT sur les résultats réels des outils. N'invente jamais un chiffre, un numéro de facture ou un nom de fichier.`;
}

function addSource(
  sourcesMap: Map<string, SourceReference>,
  source: SourceReference
) {
  const key = `${source.emailId}:${source.attachmentId ?? "email"}`;
  const existing = sourcesMap.get(key);
  if (!existing) {
    sourcesMap.set(key, source);
    return;
  }
  sourcesMap.set(key, {
    ...existing,
    filename: existing.filename || source.filename,
    mimeType: existing.mimeType || source.mimeType,
    supplierName: existing.supplierName || source.supplierName,
    invoiceNumber: existing.invoiceNumber || source.invoiceNumber,
    invoiceDate: existing.invoiceDate || source.invoiceDate,
    totalTtc: existing.totalTtc ?? source.totalTtc,
  });
}

async function executeAgentTool(
  userId: string,
  call: AgentToolCall,
  sourcesMap: Map<string, SourceReference>,
  focusQuestion?: string
): Promise<unknown> {
  const admin = createSupabaseAdminClient();
  const args = call.arguments ?? {};

  if (call.name === "search_gmail_live") {
    const query = String(args.query ?? "").trim();
    const maxResults = Math.min(Math.max(Number(args.max_results ?? 10), 1), 20);

    try {
      const { gmail } = await getValidGmailClient(userId);
      const parsedMessages = await searchGmailMessagesLive(
        gmail,
        query,
        maxResults
      );

      const results = await Promise.all(
        parsedMessages.map(async (msg) => {
          const emailId = await ensureEmailCached(userId, msg);
          if (msg.attachments.length === 0) {
            addSource(sourcesMap, {
              emailId,
              attachmentId: null,
              subject: msg.subject,
              fromName: msg.fromName,
              receivedAt: msg.receivedAt,
            });
          }

          return {
            email_id: emailId,
            gmail_id: msg.gmailId,
            subject: msg.subject,
            from_name: msg.fromName,
            from_email: msg.fromEmail,
            received_at: msg.receivedAt,
            snippet: msg.snippet,
            body_excerpt: msg.bodyText.slice(0, 2500),
            attachments: msg.attachments.map((att) => ({
              gmail_attachment_id: att.gmailAttachmentId,
              filename: att.filename,
              mime_type: att.mimeType,
              size_bytes: att.sizeBytes,
            })),
          };
        })
      );

      return {
        count: results.length,
        query_used: query,
        messages: results,
      };
    } catch (err) {
      if (err instanceof GmailReconnectRequiredError) {
        return {
          error: err.message,
          needs_reconnect: true,
        };
      }
      return {
        error:
          err instanceof Error
            ? err.message
            : "Erreur lors de la recherche en direct dans Gmail.",
      };
    }
  }

  if (call.name === "read_gmail_attachment") {
    const gmailId = String(args.gmail_id ?? "").trim();
    const gmailAttachmentId = String(args.gmail_attachment_id ?? "").trim();
    const filename = String(args.filename ?? "document.pdf").trim();
    const mimeType = String(args.mime_type ?? "application/pdf").trim();
    const emailIdArg = args.email_id ? String(args.email_id) : null;

    if (!gmailId || !gmailAttachmentId) {
      return { error: "gmail_id et gmail_attachment_id sont requis." };
    }

    try {
      const extracted = await fetchAndExtractAttachment({
        userId,
        emailId: emailIdArg,
        gmailId,
        gmailAttachmentId,
        filename,
        mimeType,
        focusQuestion,
      });

      const { data: emailMeta } = await admin
        .from("emails")
        .select("subject, from_name, received_at")
        .eq("id", extracted.emailId)
        .eq("user_id", userId)
        .maybeSingle();

      const inv = extracted.invoice as
        | {
            supplier_name?: string;
            invoice_number?: string | null;
            invoice_date?: string | null;
            total_ttc?: number | null;
          }
        | null
        | undefined;

      addSource(sourcesMap, {
        emailId: extracted.emailId,
        attachmentId: extracted.attachmentId,
        subject: emailMeta?.subject ?? filename,
        fromName: emailMeta?.from_name ?? inv?.supplier_name ?? "Fournisseur",
        receivedAt:
          emailMeta?.received_at ??
          inv?.invoice_date ??
          new Date().toISOString(),
        filename: extracted.filename,
        mimeType: extracted.mimeType,
        supplierName: inv?.supplier_name ?? null,
        invoiceNumber: inv?.invoice_number ?? null,
        invoiceDate: inv?.invoice_date ?? null,
        totalTtc:
          inv?.total_ttc !== null && inv?.total_ttc !== undefined
            ? Number(inv.total_ttc)
            : null,
      });

      return {
        email_id: extracted.emailId,
        attachment_id: extracted.attachmentId,
        filename: extracted.filename,
        is_invoice: extracted.isInvoice,
        invoice: extracted.invoice,
        extracted_text: extracted.extractedText.slice(0, 12000),
      };
    } catch (err) {
      if (err instanceof GmailReconnectRequiredError) {
        return { error: err.message, needs_reconnect: true };
      }
      return {
        error:
          err instanceof Error
            ? err.message
            : `Impossible de lire la pièce jointe ${filename}.`,
      };
    }
  }

  if (call.name === "search_emails_and_documents") {
    const query = String(args.query ?? "").trim();
    const limit = Math.min(Math.max(Number(args.limit ?? 8), 1), 15);
    if (!query) return { results: [] };

    const embedding = await embedText(query);
    const { data: chunks, error } = await admin.rpc("match_document_chunks", {
      query_embedding: embedding,
      query_text: query,
      match_user_id: userId,
      match_count: limit,
    });

    if (error) {
      return { error: error.message, results: [] };
    }

    const emailIds = Array.from(
      new Set((chunks ?? []).map((c: { email_id: string }) => c.email_id))
    );
    const attachmentIds = Array.from(
      new Set(
        (chunks ?? [])
          .map((c: { attachment_id: string | null }) => c.attachment_id)
          .filter(Boolean)
      )
    );

    const [{ data: emailRows }, { data: attRows }] = await Promise.all([
      emailIds.length
        ? admin
            .from("emails")
            .select("id, subject, from_name, from_email, received_at")
            .in("id", emailIds)
            .eq("user_id", userId)
        : Promise.resolve({ data: [] }),
      attachmentIds.length
        ? admin
            .from("attachments")
            .select("id, filename, mime_type")
            .in("id", attachmentIds)
            .eq("user_id", userId)
        : Promise.resolve({ data: [] }),
    ]);

    const emailMap = new Map((emailRows ?? []).map((e) => [e.id, e]));
    const attMap = new Map((attRows ?? []).map((a) => [a.id, a]));

    const results = (chunks ?? []).map(
      (chunk: {
        email_id: string;
        attachment_id: string | null;
        source_type: string;
        content: string;
        score: number;
      }) => {
        const em = emailMap.get(chunk.email_id);
        const att = chunk.attachment_id
          ? attMap.get(chunk.attachment_id)
          : undefined;
        if (em) {
          addSource(sourcesMap, {
            emailId: em.id,
            attachmentId: att?.id ?? null,
            subject: em.subject ?? "(Sans objet)",
            fromName: em.from_name ?? em.from_email ?? "Expéditeur",
            receivedAt: em.received_at,
            filename: att?.filename ?? null,
            mimeType: att?.mime_type ?? null,
          });
        }
        return {
          email_id: chunk.email_id,
          attachment_id: chunk.attachment_id,
          source_type: chunk.source_type,
          subject: em?.subject ?? null,
          from_name: em?.from_name ?? null,
          received_at: em?.received_at ?? null,
          filename: att?.filename ?? null,
          excerpt: chunk.content,
          relevance: Number(chunk.score?.toFixed(4) ?? 0),
        };
      }
    );

    return { results };
  }

  if (call.name === "query_invoices") {
    let query = admin
      .from("invoices")
      .select(
        "id, email_id, attachment_id, supplier_name, invoice_number, invoice_date, due_date, subtotal_ht, tax_tva, total_ttc, currency, category, payment_status, summary, emails(subject, from_name, received_at), attachments(filename, mime_type)"
      )
      .eq("user_id", userId)
      .order("invoice_date", { ascending: false })
      .limit(100);

    if (args.supplier) {
      const norm = normalizeTextKey(String(args.supplier));
      query = query.ilike("supplier_normalized", `%${norm}%`);
    }
    if (args.category) {
      query = query.eq("category", String(args.category));
    }
    if (args.payment_status) {
      query = query.eq("payment_status", String(args.payment_status));
    }
    if (args.date_from) {
      query = query.gte("invoice_date", String(args.date_from));
    }
    if (args.date_to) {
      query = query.lte("invoice_date", String(args.date_to));
    }

    const { data, error } = await query;
    if (error) return { error: error.message };

    const rows = data ?? [];
    let totalHt = 0;
    let totalTva = 0;
    let totalTtc = 0;

    for (const r of rows) {
      totalHt += Number(r.subtotal_ht ?? 0);
      totalTva += Number(r.tax_tva ?? 0);
      totalTtc += Number(r.total_ttc ?? 0);

      const em = Array.isArray(r.emails) ? r.emails[0] : r.emails;
      const att = Array.isArray(r.attachments) ? r.attachments[0] : r.attachments;
      addSource(sourcesMap, {
        emailId: r.email_id,
        attachmentId: r.attachment_id,
        subject: em?.subject ?? `Facture ${r.supplier_name}`,
        fromName: em?.from_name ?? r.supplier_name,
        receivedAt: em?.received_at ?? r.invoice_date ?? new Date().toISOString(),
        filename: att?.filename ?? null,
        mimeType: att?.mime_type ?? null,
        supplierName: r.supplier_name,
        invoiceNumber: r.invoice_number ?? null,
        invoiceDate: r.invoice_date ?? null,
        totalTtc: r.total_ttc ? Number(r.total_ttc) : null,
      });
    }

    return {
      count: rows.length,
      totals: {
        subtotal_ht: Number(totalHt.toFixed(2)),
        tax_tva: Number(totalTva.toFixed(2)),
        total_ttc: Number(totalTtc.toFixed(2)),
      },
      invoices: rows.map((r) => ({
        id: r.id,
        email_id: r.email_id,
        attachment_id: r.attachment_id,
        supplier_name: r.supplier_name,
        invoice_number: r.invoice_number,
        invoice_date: r.invoice_date,
        due_date: r.due_date,
        subtotal_ht: r.subtotal_ht,
        tax_tva: r.tax_tva,
        total_ttc: r.total_ttc,
        category: r.category,
        payment_status: r.payment_status,
        summary: r.summary,
      })),
    };
  }

  if (call.name === "compare_product_prices") {
    const productQuery = normalizeTextKey(String(args.product_query ?? ""));
    if (!productQuery) return { items: [] };

    const { data, error } = await admin
      .from("invoice_line_items")
      .select(
        "id, description, quantity, unit, unit_price_ht, total_ht, tax_rate, invoices!inner(id, email_id, attachment_id, supplier_name, supplier_normalized, invoice_number, invoice_date, emails(subject, from_name, received_at), attachments(filename, mime_type))"
      )
      .eq("user_id", userId)
      .ilike("product_normalized", `%${productQuery}%`)
      .limit(60);

    if (error) return { error: error.message };

    const supplierFilter = args.supplier
      ? normalizeTextKey(String(args.supplier))
      : null;

    const items = (data ?? [])
      .map((row) => {
        const inv = Array.isArray(row.invoices)
          ? row.invoices[0]
          : row.invoices;
        if (!inv) return null;
        if (
          supplierFilter &&
          !String(inv.supplier_normalized ?? "").includes(supplierFilter)
        ) {
          return null;
        }
        const em = Array.isArray(inv.emails) ? inv.emails[0] : inv.emails;
        const att = Array.isArray(inv.attachments)
          ? inv.attachments[0]
          : inv.attachments;
        addSource(sourcesMap, {
          emailId: inv.email_id,
          attachmentId: inv.attachment_id,
          subject: em?.subject ?? `Facture ${inv.supplier_name}`,
          fromName: em?.from_name ?? inv.supplier_name,
          receivedAt:
            em?.received_at ?? inv.invoice_date ?? new Date().toISOString(),
          filename: att?.filename ?? null,
          mimeType: att?.mime_type ?? null,
          supplierName: inv.supplier_name,
          invoiceNumber: inv.invoice_number ?? null,
          invoiceDate: inv.invoice_date ?? null,
        });
        return {
          supplier_name: inv.supplier_name,
          invoice_date: inv.invoice_date,
          invoice_number: inv.invoice_number,
          description: row.description,
          quantity: row.quantity,
          unit: row.unit,
          unit_price_ht: row.unit_price_ht,
          total_ht: row.total_ht,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) =>
        String(a.invoice_date ?? "").localeCompare(String(b.invoice_date ?? ""))
      );

    return { count: items.length, items };
  }

  if (call.name === "get_supplier_summary") {
    let dateFrom = args.date_from ? String(args.date_from) : null;
    let dateTo = args.date_to ? String(args.date_to) : null;

    if (args.month && /^\d{4}-\d{2}$/.test(String(args.month))) {
      const m = String(args.month);
      dateFrom = `${m}-01`;
      const [y, mo] = m.split("-").map(Number);
      const lastDay = new Date(y, mo, 0).getDate();
      dateTo = `${m}-${String(lastDay).padStart(2, "0")}`;
    }

    let query = admin
      .from("invoices")
      .select(
        "supplier_name, invoice_number, subtotal_ht, tax_tva, total_ttc, invoice_date, email_id, attachment_id, emails(subject, from_name, received_at), attachments(filename, mime_type)"
      )
      .eq("user_id", userId);

    if (dateFrom) query = query.gte("invoice_date", dateFrom);
    if (dateTo) query = query.lte("invoice_date", dateTo);

    const { data, error } = await query;
    if (error) return { error: error.message };

    const groups = new Map<
      string,
      { supplier: string; count: number; total_ht: number; total_ttc: number }
    >();

    for (const r of data ?? []) {
      const key = r.supplier_name;
      const current = groups.get(key) ?? {
        supplier: key,
        count: 0,
        total_ht: 0,
        total_ttc: 0,
      };
      current.count += 1;
      current.total_ht += Number(r.subtotal_ht ?? 0);
      current.total_ttc += Number(r.total_ttc ?? 0);
      groups.set(key, current);

      const em = Array.isArray(r.emails) ? r.emails[0] : r.emails;
      const att = Array.isArray(r.attachments) ? r.attachments[0] : r.attachments;
      addSource(sourcesMap, {
        emailId: r.email_id,
        attachmentId: r.attachment_id,
        subject: em?.subject ?? `Facture ${r.supplier_name}`,
        fromName: em?.from_name ?? r.supplier_name,
        receivedAt: em?.received_at ?? r.invoice_date ?? new Date().toISOString(),
        filename: att?.filename ?? null,
        mimeType: att?.mime_type ?? null,
        supplierName: r.supplier_name,
        invoiceNumber: r.invoice_number ?? null,
        invoiceDate: r.invoice_date ?? null,
        totalTtc: r.total_ttc ? Number(r.total_ttc) : null,
      });
    }

    const summary = Array.from(groups.values())
      .map((g) => ({
        ...g,
        total_ht: Number(g.total_ht.toFixed(2)),
        total_ttc: Number(g.total_ttc.toFixed(2)),
      }))
      .sort((a, b) => b.total_ttc - a.total_ttc);

    return {
      period: { date_from: dateFrom, date_to: dateTo },
      suppliers: summary,
      grand_total_ttc: Number(
        summary.reduce((acc, s) => acc + s.total_ttc, 0).toFixed(2)
      ),
    };
  }

  if (call.name === "get_email_details") {
    const emailId = String(args.email_id ?? "");
    if (!emailId) return { error: "email_id manquant" };

    const [{ data: email }, { data: attachments }, { data: invoices }] =
      await Promise.all([
        admin
          .from("emails")
          .select("id, subject, from_name, from_email, received_at, body_text")
          .eq("id", emailId)
          .eq("user_id", userId)
          .maybeSingle(),
        admin
          .from("attachments")
          .select("id, filename, mime_type, extracted_text, is_invoice")
          .eq("email_id", emailId)
          .eq("user_id", userId),
        admin
          .from("invoices")
          .select(
            "id, supplier_name, invoice_number, invoice_date, subtotal_ht, total_ttc, payment_status"
          )
          .eq("email_id", emailId)
          .eq("user_id", userId),
      ]);

    if (!email) return { error: "Email introuvable" };

    addSource(sourcesMap, {
      emailId: email.id,
      attachmentId: attachments?.[0]?.id ?? null,
      subject: email.subject ?? "(Sans objet)",
      fromName: email.from_name ?? email.from_email ?? "Expéditeur",
      receivedAt: email.received_at,
      filename: attachments?.[0]?.filename ?? null,
      mimeType: attachments?.[0]?.mime_type ?? null,
    });

    return {
      email: {
        ...email,
        body_text: (email.body_text ?? "").slice(0, 6000),
      },
      attachments: (attachments ?? []).map((a) => ({
        ...a,
        extracted_text: (a.extracted_text ?? "").slice(0, 4000),
      })),
      invoices: invoices ?? [],
    };
  }

  return { error: `Outil inconnu : ${call.name}` };
}

export async function runRestaurantAgent(params: {
  userId: string;
  question: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<{ answer: string; sources: SourceReference[] }> {
  const ai = getGeminiClient();
  const sourcesMap = new Map<string, SourceReference>();
  const systemInstruction = buildSystemInstruction();

  const recentHistory = (params.history ?? []).slice(-6);
  const historyPrompt =
    recentHistory.length > 0
      ? `Historique récent de la conversation :\n${recentHistory
          .map((m) =>
            `${m.role === "user" ? "Utilisatrice" : "BistroMail"} : ${m.content}`
          )
          .join("\n")}\n\nNouvelle question de l'utilisatrice : ${params.question}`
      : params.question;

  let interaction = await ai.interactions.create({
    model: AGENT_MODEL,
    system_instruction: systemInstruction,
    tools: AGENT_TOOLS,
    input: historyPrompt,
  });

  for (let round = 0; round < 8; round += 1) {
    const functionCalls = (interaction.steps ?? []).filter(
      (step): step is { type: "function_call" } & AgentToolCall =>
        step.type === "function_call"
    );

    if (functionCalls.length === 0) {
      break;
    }

    const toolResults = await Promise.all(
      functionCalls.map(async (call) => {
        const result = await executeAgentTool(
          params.userId,
          call,
          sourcesMap,
          params.question
        );
        return {
          type: "function_result" as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(result),
        };
      })
    );

    interaction = await ai.interactions.create({
      model: AGENT_MODEL,
      previous_interaction_id: interaction.id,
      system_instruction: systemInstruction,
      tools: AGENT_TOOLS,
      input: toolResults,
    });
  }

  const orderedSources = Array.from(sourcesMap.values())
    .sort((a, b) => {
      const aScore = (a.attachmentId ? 2 : 0) + (a.invoiceNumber || a.supplierName ? 1 : 0);
      const bScore = (b.attachmentId ? 2 : 0) + (b.invoiceNumber || b.supplierName ? 1 : 0);
      return bScore - aScore;
    })
    .slice(0, 8);

  return {
    answer:
      interaction.output_text?.trim() ||
      "Je n'ai pas pu formuler de réponse à partir de vos documents.",
    sources: orderedSources,
  };
}
