export type PaymentStatus = "a_verifier" | "payee" | "impayee";

export type InvoiceCategory =
  | "Boissons"
  | "Viande"
  | "Poisson"
  | "Primeur"
  | "Épicerie"
  | "Matériel"
  | "Énergie"
  | "Loyer"
  | "Services"
  | "Autre";

export interface SourceReference {
  emailId: string;
  attachmentId?: string | null;
  subject: string;
  fromName: string;
  receivedAt: string;
  filename?: string | null;
  mimeType?: string | null;
  supplierName?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  totalTtc?: number | null;
}

export interface ConversationSummaryDTO {
  id: string;
  title: string;
  updated_at: string;
}

export interface ChatMessageDTO {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: SourceReference[];
  created_at: string;
}

export interface InvoiceRecord {
  id: string;
  email_id: string;
  attachment_id: string | null;
  supplier_name: string;
  supplier_normalized: string;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  subtotal_ht: number | null;
  tax_tva: number | null;
  total_ttc: number | null;
  currency: string;
  category: string;
  payment_status: PaymentStatus;
  summary: string | null;
  created_at: string;
  filename?: string | null;
  mime_type?: string | null;
  email_subject?: string | null;
  received_at?: string | null;
}

export interface SyncStatusDTO {
  lastSyncAt: string | null;
  needsReconnect: boolean;
  emailCount: number;
  invoiceCount: number;
  attachmentCount: number;
}
