"use client";

import { useEffect, useState } from "react";
import {
  Calendar,
  Download,
  FileText,
  Mail,
  Receipt,
  X,
} from "lucide-react";

interface EmailDetailsResponse {
  email: {
    id: string;
    subject: string;
    from_name: string;
    from_email: string;
    received_at: string;
    body_text: string;
    snippet: string;
  };
  attachments: Array<{
    id: string;
    filename: string;
    mime_type: string;
    size_bytes: number;
    is_invoice: boolean;
    extracted_text: string | null;
  }>;
  invoices: Array<{
    id: string;
    supplier_name: string;
    invoice_number: string | null;
    invoice_date: string | null;
    subtotal_ht: number | null;
    tax_tva: number | null;
    total_ttc: number | null;
    category: string;
    payment_status: string;
    summary: string | null;
  }>;
}

interface DocumentDrawerProps {
  emailId: string | null;
  initialAttachmentId?: string | null;
  onClose: () => void;
}

function formatDateFr(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function formatEuro(val?: number | null): string {
  if (val === null || val === undefined) return "—";
  return `${Number(val).toFixed(2).replace(".", ",")} €`;
}

export function DocumentDrawer({
  emailId,
  initialAttachmentId,
  onClose,
}: DocumentDrawerProps) {
  if (!emailId) return null;
  return (
    <DocumentDrawerContent
      key={`${emailId}:${initialAttachmentId ?? ""}`}
      emailId={emailId}
      initialAttachmentId={initialAttachmentId}
      onClose={onClose}
    />
  );
}

function DocumentDrawerContent({
  emailId,
  initialAttachmentId,
  onClose,
}: {
  emailId: string;
  initialAttachmentId?: string | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<EmailDetailsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeAttachmentId, setActiveAttachmentId] = useState<string | null>(
    initialAttachmentId ?? null
  );

  useEffect(() => {
    let cancelled = false;

    fetch(`/api/emails/${emailId}`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("Impossible de charger ce document.");
        }
        return (await res.json()) as EmailDetailsResponse;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json);
        if (!initialAttachmentId && json.attachments.length > 0) {
          setActiveAttachmentId(json.attachments[0].id);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Erreur lors du chargement."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [emailId, initialAttachmentId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeAttachment =
    data?.attachments.find((a) => a.id === activeAttachmentId) ??
    data?.attachments[0] ??
    null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1C1917]/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Aperçu du document source"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-2xl bg-[#FAF8F5] h-full flex flex-col border-l border-[#E6DFD5] shadow-2xl sm:rounded-l-[14px] overflow-hidden">
        <header className="bg-white border-b border-[#E6DFD5] px-5 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#6B625B] mb-1">
              <Mail className="w-3.5 h-3.5 text-[#B84A27]" />
              <span className="truncate font-medium text-[#1C1917]">
                {data?.email.from_name ?? "Chargement..."}
              </span>
              {data?.email.received_at && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    <Calendar className="w-3 h-3" />
                    {formatDateFr(data.email.received_at)}
                  </span>
                </>
              )}
            </div>
            <h2 className="font-display text-lg font-semibold tracking-tight text-[#1C1917] line-clamp-2">
              {data?.email.subject ?? "Document source"}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-[6px] text-[#6B625B] hover:text-[#1C1917] hover:bg-[#F1ECE4] transition-colors cursor-pointer shrink-0"
            aria-label="Fermer l'aperçu"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && (
            <div className="py-12 text-center text-sm text-[#6B625B]">
              Chargement du mail et des pièces jointes...
            </div>
          )}

          {error && (
            <div className="rounded-[10px] border border-[#B84A27]/30 bg-[#B84A27]/8 px-4 py-3 text-sm text-[#9A3B1E]">
              {error}
            </div>
          )}

          {data && !loading && (
            <>
              {data.invoices.length > 0 && (
                <section className="bg-white border border-[#E6DFD5] rounded-[10px] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1917]">
                    <Receipt className="w-4 h-4 text-[#B84A27]" />
                    <span>Informations comptables extraites</span>
                  </div>
                  {data.invoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#F1ECE4] text-sm"
                    >
                      <div>
                        <p className="text-xs text-[#6B625B]">Fournisseur</p>
                        <p className="font-medium text-[#1C1917]">
                          {inv.supplier_name}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#6B625B]">N° / Date</p>
                        <p className="font-medium text-[#1C1917]">
                          {inv.invoice_number || "—"}
                        </p>
                        <p className="text-xs text-[#6B625B]">
                          {formatDateFr(inv.invoice_date)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#6B625B]">Montant HT</p>
                        <p className="font-medium text-[#1C1917]">
                          {formatEuro(inv.subtotal_ht)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#6B625B]">Total TTC</p>
                        <p className="font-semibold text-[#B84A27]">
                          {formatEuro(inv.total_ttc)}
                        </p>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {data.attachments.length > 0 && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {data.attachments.map((att) => {
                        const isActive = activeAttachment?.id === att.id;
                        return (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => setActiveAttachmentId(att.id)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-medium border transition-colors cursor-pointer ${
                              isActive
                                ? "bg-[#B84A27] text-white border-[#B84A27]"
                                : "bg-white text-[#1C1917] border-[#E6DFD5] hover:bg-[#F1ECE4]"
                            }`}
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span className="max-w-[200px] truncate">
                              {att.filename}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {activeAttachment && (
                      <a
                        href={`/api/attachments/${activeAttachment.id}?download=1`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-medium bg-white border border-[#E6DFD5] text-[#1C1917] hover:bg-[#F1ECE4] transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[#B84A27]" />
                        <span>Télécharger le fichier</span>
                      </a>
                    )}
                  </div>

                  {activeAttachment && (
                    <div className="bg-white border border-[#E6DFD5] rounded-[10px] overflow-hidden">
                      {activeAttachment.mime_type === "application/pdf" ? (
                        <iframe
                          src={`/api/attachments/${activeAttachment.id}`}
                          title={activeAttachment.filename}
                          className="w-full h-[460px] border-0"
                        />
                      ) : activeAttachment.mime_type.startsWith("image/") ? (
                        <div className="p-3 flex justify-center bg-[#F1ECE4]/40">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/attachments/${activeAttachment.id}`}
                            alt={activeAttachment.filename}
                            className="max-h-[460px] w-auto rounded-[6px] object-contain"
                          />
                        </div>
                      ) : (
                        <div className="p-6 text-center text-sm text-[#6B625B]">
                          Aperçu non disponible pour ce format. Utilisez le bouton
                          Télécharger ci-dessus.
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              <section className="bg-white border border-[#E6DFD5] rounded-[10px] p-4">
                <h3 className="text-xs font-semibold text-[#6B625B] mb-2">
                  Message d&apos;origine
                </h3>
                <div className="text-sm leading-relaxed text-[#1C1917] whitespace-pre-wrap break-words">
                  {data.email.body_text || data.email.snippet || "(Message vide)"}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
