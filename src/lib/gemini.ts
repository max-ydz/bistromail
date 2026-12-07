import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { getRequiredEnv } from "@/lib/env";

export const AGENT_MODEL = "gemini-4-hydrogen";
export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 768;

export function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: getRequiredEnv("GEMINI_API_KEY"),
  });
}

export function normalizeTextKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export async function embedText(text: string): Promise<number[]> {
  const trimmed = text.trim();
  if (!trimmed) {
    return new Array(EMBEDDING_DIMENSIONS).fill(0);
  }
  const ai = getGeminiClient();
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: trimmed.slice(0, 8000),
    config: {
      outputDimensionality: EMBEDDING_DIMENSIONS,
    },
  });

  const values = response.embeddings?.[0]?.values;
  if (!values || values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error("Embedding Gemini invalide ou vide.");
  }
  return values;
}

const LineItemSchema = z.object({
  description: z.string().default("Article"),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  unit_price_ht: z.number().nullable().optional(),
  total_ht: z.number().nullable().optional(),
  tax_rate: z.number().nullable().optional(),
});

const InvoiceDataSchema = z.object({
  supplier_name: z.string(),
  invoice_number: z.string().nullable().optional(),
  invoice_date: z.string().nullable().optional(),
  due_date: z.string().nullable().optional(),
  subtotal_ht: z.number().nullable().optional(),
  tax_tva: z.number().nullable().optional(),
  total_ttc: z.number().nullable().optional(),
  currency: z.string().default("EUR"),
  category: z
    .enum([
      "Boissons",
      "Viande",
      "Poisson",
      "Primeur",
      "Épicerie",
      "Matériel",
      "Énergie",
      "Loyer",
      "Services",
      "Autre",
    ])
    .default("Autre"),
  summary: z.string().nullable().optional(),
  line_items: z.array(LineItemSchema).default([]),
});

const AttachmentExtractionSchema = z.object({
  extracted_text: z.string().default(""),
  is_invoice: z.boolean().default(false),
  invoice: InvoiceDataSchema.nullable().optional(),
});

export type AttachmentExtractionResult = z.infer<
  typeof AttachmentExtractionSchema
>;

const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    extracted_text: {
      type: "string",
      description:
        "Transcription fidèle et complète du texte visible dans le document (OCR inclus pour les scans ou photos), en français.",
    },
    is_invoice: {
      type: "boolean",
      description:
        "true si le document est une facture, un avoir, un reçu de caisse ou un relevé fournisseur avec montants ; false sinon.",
    },
    invoice: {
      type: ["object", "null"],
      description: "Données comptables structurées si is_invoice vaut true, sinon null.",
      properties: {
        supplier_name: {
          type: "string",
          description: "Nom commercial clair du fournisseur (ex: Metro, Transgourmet, Pomme de Pain, EDF).",
        },
        invoice_number: { type: ["string", "null"] },
        invoice_date: {
          type: ["string", "null"],
          description: "Date d'émission au format YYYY-MM-DD si disponible.",
        },
        due_date: {
          type: ["string", "null"],
          description: "Date d'échéance au format YYYY-MM-DD si disponible.",
        },
        subtotal_ht: { type: ["number", "null"] },
        tax_tva: { type: ["number", "null"] },
        total_ttc: { type: ["number", "null"] },
        currency: { type: "string" },
        category: {
          type: "string",
          enum: [
            "Boissons",
            "Viande",
            "Poisson",
            "Primeur",
            "Épicerie",
            "Matériel",
            "Énergie",
            "Loyer",
            "Services",
            "Autre",
          ],
        },
        summary: {
          type: ["string", "null"],
          description: "Résumé en une phrase courte en français (ex: Commande boissons et fûts de bière).",
        },
        line_items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              description: { type: "string" },
              quantity: { type: ["number", "null"] },
              unit: { type: ["string", "null"] },
              unit_price_ht: { type: ["number", "null"] },
              total_ht: { type: ["number", "null"] },
              tax_rate: { type: ["number", "null"] },
            },
            required: ["description"],
          },
        },
      },
      required: ["supplier_name", "currency", "category", "line_items"],
    },
  },
  required: ["extracted_text", "is_invoice"],
};

function sanitizeJsonOutput(raw: string | undefined): unknown {
  if (!raw) return {};
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

export async function extractAttachmentWithGemini(
  buffer: Buffer,
  mimeType: string,
  filename: string,
  focusQuestion?: string
): Promise<AttachmentExtractionResult> {
  const ai = getGeminiClient();
  const base64 = buffer.toString("base64");

  const mediaBlock =
    mimeType === "application/pdf"
      ? {
          type: "document" as const,
          data: base64,
          mime_type: "application/pdf" as const,
        }
      : {
          type: "image" as const,
          data: base64,
          mime_type: mimeType,
        };

  const focusNote = focusQuestion
    ? `\nAttention particulière : l'utilisatrice cherche des informations liées à "${focusQuestion}". Assure-toi de transcrire fidèlement tous les montants, lignes et détails pertinents.`
    : "";

  const prompt = `Tu es un assistant comptable spécialisé dans la restauration en France.
Analyse attentivement cette pièce jointe nommée "${filename}" (${mimeType}).
1. Transcris fidèlement tout le texte lisible (y compris sur scan ou photo, tableaux, montants unitaires et totaux) dans "extracted_text".
2. Détermine s'il s'agit d'une facture, d'un reçu, d'un avoir ou d'un relevé avec montant à payer ("is_invoice"). Un simple devis non facturé, un catalogue ou une carte de visite vaut false.
3. Si "is_invoice" est true, extrais avec précision le fournisseur, le numéro de facture, les dates au format YYYY-MM-DD, les montants HT / TVA / TTC en euros (nombres décimaux), la catégorie métier restauration la plus adaptée, un résumé court et les lignes de produits principales.${focusNote}`;

  const interaction = await ai.interactions.create({
    model: AGENT_MODEL,
    store: false,
    input: [
      {
        type: "user_input",
        content: [mediaBlock, { type: "text", text: prompt }],
      },
    ],
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: EXTRACTION_JSON_SCHEMA,
    },
  });

  const parsed = sanitizeJsonOutput(interaction.output_text);
  return AttachmentExtractionSchema.parse(parsed);
}

export async function extractEmailInvoiceWithGemini(params: {
  subject: string;
  fromName: string;
  receivedAt: string;
  bodyText: string;
}): Promise<AttachmentExtractionResult | null> {
  const lower = `${params.subject} ${params.bodyText.slice(0, 1200)}`.toLowerCase();
  const looksLikeInvoice =
    /(facture|avoir|reçu|recu|paiement|montant\s*ttc|total\s*ttc|échéance|echeance|prélèvement|prelevement|tva)/i.test(
      lower
    );
  if (!looksLikeInvoice) {
    return null;
  }

  const ai = getGeminiClient();
  const prompt = `Tu es un assistant comptable pour un restaurant.
Analyse cet email (sans pièce jointe PDF) pour savoir s'il contient lui-même une facture complète (par exemple facture dématérialisée EDF, téléphone, abonnement caisse, livraison).
Expéditeur : ${params.fromName}
Date réception : ${params.receivedAt}
Objet : ${params.subject}

Contenu :
${params.bodyText.slice(0, 6000)}

Si ce mail est juste une notification ("votre facture est disponible dans votre espace client") sans montant clair ni détail facturé, mets is_invoice à false. S'il contient une vraie facture avec montant TTC/HT, extrais les champs.`;

  const interaction = await ai.interactions.create({
    model: AGENT_MODEL,
    store: false,
    input: prompt,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: EXTRACTION_JSON_SCHEMA,
    },
  });

  const parsed = sanitizeJsonOutput(interaction.output_text);
  return AttachmentExtractionSchema.parse(parsed);
}
