import type { gmail_v1 } from "googleapis";

export const SUPPORTED_ATTACHMENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
]);

export interface ParsedGmailAttachment {
  gmailAttachmentId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ParsedGmailMessage {
  gmailId: string;
  threadId: string | null;
  fromName: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  bodyText: string;
  receivedAt: string;
  attachments: ParsedGmailAttachment[];
}

function decodeBase64Url(data: string): string {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf-8");
}

function decodeBase64UrlBuffer(data: string): Buffer {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64");
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&euro;/gi, "€")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function parseFromHeader(rawFrom: string): { fromName: string; fromEmail: string } {
  const match = rawFrom.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    const name = match[1].replace(/^["']|["']$/g, "").trim();
    const email = match[2].trim();
    return {
      fromName: name || email,
      fromEmail: email,
    };
  }
  const clean = rawFrom.trim();
  return {
    fromName: clean || "Expéditeur inconnu",
    fromEmail: clean,
  };
}

function extractParts(
  part: gmail_v1.Schema$MessagePart | undefined,
  plainTexts: string[],
  htmlTexts: string[],
  attachments: ParsedGmailAttachment[]
) {
  if (!part) return;

  const mimeType = (part.mimeType ?? "").toLowerCase();
  const filename = part.filename?.trim() ?? "";

  if (part.body?.attachmentId && filename) {
    const normalizedMime = mimeType === "image/jpg" ? "image/jpeg" : mimeType;
    const isPdfByExt = filename.toLowerCase().endsWith(".pdf");
    const effectiveMime =
      normalizedMime === "application/octet-stream" && isPdfByExt
        ? "application/pdf"
        : normalizedMime;

    if (SUPPORTED_ATTACHMENT_MIME_TYPES.has(effectiveMime)) {
      attachments.push({
        gmailAttachmentId: part.body.attachmentId,
        filename,
        mimeType: effectiveMime,
        sizeBytes: part.body.size ?? 0,
      });
    }
  } else if (part.body?.data) {
    if (mimeType === "text/plain") {
      plainTexts.push(decodeBase64Url(part.body.data));
    } else if (mimeType === "text/html") {
      htmlTexts.push(decodeBase64Url(part.body.data));
    }
  }

  if (part.parts && part.parts.length > 0) {
    for (const child of part.parts) {
      extractParts(child, plainTexts, htmlTexts, attachments);
    }
  }
}

export async function listRecentGmailMessageIds(
  gmail: gmail_v1.Gmail,
  lookbackDays: number,
  maxTotal = 400
): Promise<string[]> {
  const query = `newer_than:${lookbackDays}d -in:spam -in:trash -category:promotions -category:social`;
  const ids: string[] = [];
  let pageToken: string | undefined;

  while (ids.length < maxTotal) {
    const res = await gmail.users.messages.list({
      userId: "me",
      q: query,
      maxResults: Math.min(100, maxTotal - ids.length),
      pageToken,
    });

    const batch = res.data.messages ?? [];
    for (const item of batch) {
      if (item.id) {
        ids.push(item.id);
      }
    }

    pageToken = res.data.nextPageToken ?? undefined;
    if (!pageToken || batch.length === 0) {
      break;
    }
  }

  return ids;
}

export async function fetchGmailMessageDetails(
  gmail: gmail_v1.Gmail,
  gmailId: string
): Promise<ParsedGmailMessage> {
  const res = await gmail.users.messages.get({
    userId: "me",
    id: gmailId,
    format: "full",
  });

  const msg = res.data;
  const headers = msg.payload?.headers ?? [];
  const getHeader = (name: string) =>
    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

  const { fromName, fromEmail } = parseFromHeader(getHeader("From"));
  const subject = getHeader("Subject") || "(Sans objet)";
  const internalDateMs = msg.internalDate ? Number(msg.internalDate) : Date.now();
  const receivedAt = new Date(internalDateMs).toISOString();

  const plainTexts: string[] = [];
  const htmlTexts: string[] = [];
  const attachments: ParsedGmailAttachment[] = [];

  extractParts(msg.payload, plainTexts, htmlTexts, attachments);

  const rawBody =
    plainTexts.length > 0
      ? plainTexts.join("\n\n").trim()
      : stripHtmlTags(htmlTexts.join("\n\n"));

  return {
    gmailId,
    threadId: msg.threadId ?? null,
    fromName,
    fromEmail,
    subject,
    snippet: msg.snippet ?? "",
    bodyText: rawBody || msg.snippet || "",
    receivedAt,
    attachments,
  };
}

export async function downloadGmailAttachment(
  gmail: gmail_v1.Gmail,
  gmailId: string,
  attachmentId: string
): Promise<Buffer> {
  const res = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId: gmailId,
    id: attachmentId,
  });

  const data = res.data.data;
  if (!data) {
    throw new Error("Pièce jointe vide retournée par Gmail.");
  }
  return decodeBase64UrlBuffer(data);
}

export async function searchGmailMessagesLive(
  gmail: gmail_v1.Gmail,
  query: string,
  maxResults = 10
): Promise<ParsedGmailMessage[]> {
  const cleanQuery = query.trim();
  const q = cleanQuery
    ? `${cleanQuery} -in:spam -in:trash`
    : "-in:spam -in:trash";

  const listRes = await gmail.users.messages.list({
    userId: "me",
    q,
    maxResults: Math.min(Math.max(maxResults, 1), 20),
  });

  const ids = (listRes.data.messages ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id));

  if (ids.length === 0) {
    return [];
  }

  const messages = await Promise.all(
    ids.map((id) => fetchGmailMessageDetails(gmail, id))
  );
  return messages;
}
