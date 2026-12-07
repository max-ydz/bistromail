"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Receipt,
  Search,
  AlertCircle,
} from "lucide-react";
import type { InvoiceRecord, PaymentStatus } from "@/lib/types";

interface InvoicesDashboardProps {
  onOpenSource: (emailId: string, attachmentId?: string | null) => void;
}

interface InvoicesApiResponse {
  invoices: InvoiceRecord[];
  kpis: {
    totalTtc: number;
    totalHt: number;
    invoiceCount: number;
    topSupplier: string | null;
  };
  bySupplier: Array<{
    supplier: string;
    totalTtc: number;
    totalHt: number;
    count: number;
  }>;
}

const CATEGORIES = [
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
];

function getRecentMonthOptions(): Array<{ value: string; label: string }> {
  const list: Array<{ value: string; label: string }> = [
    { value: "", label: "Tous les 3 derniers mois" },
  ];
  const now = new Date();
  for (let i = 0; i < 4; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const rawLabel = d.toLocaleDateString("fr-FR", {
      month: "long",
      year: "numeric",
    });
    list.push({
      value: val,
      label: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1),
    });
  }
  return list;
}

function formatEuro(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return `${Number(val).toFixed(2).replace(".", ",")} €`;
}

function formatDateFr(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getNextStatus(current: PaymentStatus): PaymentStatus {
  if (current === "a_verifier") return "payee";
  if (current === "payee") return "impayee";
  return "a_verifier";
}

function StatusBadge({
  status,
  onClick,
}: {
  status: PaymentStatus;
  onClick: () => void;
}) {
  if (status === "payee") {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        title="Cliquer pour changer le statut"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 transition-colors cursor-pointer"
      >
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Payée</span>
      </button>
    );
  }
  if (status === "impayee") {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        title="Cliquer pour changer le statut"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-xs font-medium bg-[#B84A27]/10 text-[#9A3B1E] border border-[#B84A27]/30 hover:bg-[#B84A27]/20 transition-colors cursor-pointer"
      >
        <AlertCircle className="w-3.5 h-3.5" />
        <span>Impayée</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title="Cliquer pour changer le statut"
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-xs font-medium bg-[#F1ECE4] text-[#6B625B] border border-[#E6DFD5] hover:bg-[#E6DFD5] transition-colors cursor-pointer"
    >
      <Clock className="w-3.5 h-3.5" />
      <span>À vérifier</span>
    </button>
  );
}

export function InvoicesDashboard({ onOpenSource }: InvoicesDashboardProps) {
  const monthOptions = useMemo(() => getRecentMonthOptions(), []);
  const [month, setMonth] = useState("");
  const [category, setCategory] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");

  const [data, setData] = useState<InvoicesApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (month) params.set("month", month);
    if (category !== "all") params.set("category", category);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (search.trim()) params.set("search", search.trim());

    try {
      const res = await fetch(`/api/invoices?${params.toString()}`);
      if (!res.ok) {
        throw new Error("Impossible de charger les factures.");
      }
      const json = (await res.json()) as InvoicesApiResponse;
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erreur lors du chargement."
      );
    } finally {
      setLoading(false);
    }
  }, [month, category, statusFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadInvoices();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadInvoices]);

  async function cycleStatus(inv: InvoiceRecord) {
    const next = getNextStatus(inv.payment_status);
    setData((prev) =>
      prev
        ? {
            ...prev,
            invoices: prev.invoices.map((item) =>
              item.id === inv.id ? { ...item, payment_status: next } : item
            ),
          }
        : prev
    );

    try {
      const res = await fetch(`/api/invoices/${inv.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment_status: next }),
      });
      if (!res.ok) {
        loadInvoices();
      }
    } catch {
      loadInvoices();
    }
  }

  const exportUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (month) params.set("month", month);
    if (category !== "all") params.set("category", category);
    if (statusFilter !== "all") params.set("status", statusFilter);
    return `/api/invoices/export?${params.toString()}`;
  }, [month, category, statusFilter]);

  const chartData = (data?.bySupplier ?? []).slice(0, 8);

  return (
    <div className="max-w-6xl mx-auto w-full space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-[28px] font-semibold tracking-tight text-[#1C1917]">
            Factures &amp; dépenses fournisseurs
          </h1>
          <p className="text-sm text-[#6B625B]">
            Suivez vos achats, contrôlez vos PDF et exportez un fichier propre
            pour votre comptable.
          </p>
        </div>

        <a
          href={exportUrl}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[10px] bg-[#B84A27] hover:bg-[#9A3B1E] text-white text-sm font-medium transition-colors shadow-sm shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>Exporter pour le comptable (CSV)</span>
        </a>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E6DFD5] rounded-[10px] p-4 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
          <p className="text-xs text-[#6B625B] mb-1">Total TTC</p>
          <p className="font-display text-2xl font-semibold tracking-tight text-[#B84A27]">
            {formatEuro(data?.kpis.totalTtc ?? 0)}
          </p>
        </div>

        <div className="bg-white border border-[#E6DFD5] rounded-[10px] p-4 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
          <p className="text-xs text-[#6B625B] mb-1">Total HT</p>
          <p className="font-display text-2xl font-semibold tracking-tight text-[#1C1917]">
            {formatEuro(data?.kpis.totalHt ?? 0)}
          </p>
        </div>

        <div className="bg-white border border-[#E6DFD5] rounded-[10px] p-4 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
          <p className="text-xs text-[#6B625B] mb-1">Factures trouvées</p>
          <p className="font-display text-2xl font-semibold tracking-tight text-[#1C1917]">
            {data?.kpis.invoiceCount ?? 0}
          </p>
        </div>

        <div className="bg-white border border-[#E6DFD5] rounded-[10px] p-4 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
          <p className="text-xs text-[#6B625B] mb-1">Principal fournisseur</p>
          <p className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#1C1917] truncate">
            {data?.kpis.topSupplier || "—"}
          </p>
        </div>
      </div>

      {chartData.length > 0 && (
        <section className="bg-white border border-[#E6DFD5] rounded-[10px] p-5 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
          <div className="flex items-center gap-2 mb-4">
            <Building2 className="w-4 h-4 text-[#B84A27]" />
            <h2 className="font-display text-base font-semibold tracking-tight text-[#1C1917]">
              Dépenses TTC par fournisseur
            </h2>
          </div>
          <div className="w-full h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 16, left: 0, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#F1ECE4" />
                <XAxis
                  dataKey="supplier"
                  tick={{ fill: "#6B625B", fontSize: 12 }}
                  interval={0}
                  angle={-12}
                  textAnchor="end"
                  height={48}
                />
                <YAxis
                  tick={{ fill: "#6B625B", fontSize: 12 }}
                  tickFormatter={(v) => `${v} €`}
                />
                <Tooltip
                  formatter={(value) => [
                    `${Number(value).toFixed(2).replace(".", ",")} €`,
                    "Total TTC",
                  ]}
                  contentStyle={{
                    borderRadius: "10px",
                    borderColor: "#E6DFD5",
                    backgroundColor: "#FFFFFF",
                    fontSize: "13px",
                  }}
                />
                <Bar
                  dataKey="totalTtc"
                  fill="#B84A27"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={54}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="bg-white border border-[#E6DFD5] rounded-[10px] p-4 space-y-4 shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#6B625B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Fournisseur, n° facture..."
              className="w-full pl-9 pr-3 py-2 rounded-[6px] border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#1C1917] placeholder:text-[#6B625B]/70 focus:outline-none focus:border-[#B84A27]"
            />
          </div>

          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-full px-3 py-2 rounded-[6px] border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#1C1917] focus:outline-none focus:border-[#B84A27]"
          >
            {monthOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full px-3 py-2 rounded-[6px] border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#1C1917] focus:outline-none focus:border-[#B84A27]"
          >
            <option value="all">Toutes les catégories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full px-3 py-2 rounded-[6px] border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#1C1917] focus:outline-none focus:border-[#B84A27]"
          >
            <option value="all">Tous les statuts</option>
            <option value="a_verifier">À vérifier</option>
            <option value="payee">Payée</option>
            <option value="impayee">Impayée</option>
          </select>
        </div>

        {error && (
          <div className="rounded-[10px] border border-[#B84A27]/30 bg-[#B84A27]/8 px-4 py-3 text-sm text-[#9A3B1E]">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-sm text-[#6B625B]">
            Chargement des factures...
          </div>
        ) : (data?.invoices.length ?? 0) === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Receipt className="w-8 h-8 text-[#6B625B]/60 mx-auto" />
            <p className="text-sm font-medium text-[#1C1917]">
              Aucune facture trouvée pour ces critères
            </p>
            <p className="text-xs text-[#6B625B]">
              Lancez une synchronisation Gmail pour extraire automatiquement vos
              factures PDF et photos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E6DFD5] text-xs font-medium text-[#6B625B]">
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Fournisseur</th>
                  <th className="py-2.5 pr-4 hidden md:table-cell">Catégorie</th>
                  <th className="py-2.5 pr-4 text-right hidden sm:table-cell">
                    HT
                  </th>
                  <th className="py-2.5 pr-4 text-right">TTC</th>
                  <th className="py-2.5 pr-4">Statut</th>
                  <th className="py-2.5 text-right">Document</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] text-sm">
                {data?.invoices.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() =>
                      onOpenSource(inv.email_id, inv.attachment_id)
                    }
                    className="hover:bg-[#FAF8F5] transition-colors cursor-pointer"
                  >
                    <td className="py-3 pr-4 whitespace-nowrap text-[#6B625B]">
                      {formatDateFr(inv.invoice_date)}
                    </td>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[#1C1917]">
                        {inv.supplier_name}
                      </p>
                      <p className="text-xs text-[#6B625B] truncate max-w-[220px]">
                        {inv.invoice_number
                          ? `N° ${inv.invoice_number}`
                          : inv.summary || inv.email_subject || ""}
                      </p>
                    </td>
                    <td className="py-3 pr-4 hidden md:table-cell text-[#6B625B]">
                      {inv.category}
                    </td>
                    <td className="py-3 pr-4 text-right hidden sm:table-cell text-[#6B625B] whitespace-nowrap">
                      {formatEuro(inv.subtotal_ht)}
                    </td>
                    <td className="py-3 pr-4 text-right font-semibold text-[#1C1917] whitespace-nowrap">
                      {formatEuro(inv.total_ttc)}
                    </td>
                    <td className="py-3 pr-4">
                      <StatusBadge
                        status={inv.payment_status}
                        onClick={() => cycleStatus(inv)}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSource(inv.email_id, inv.attachment_id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#E6DFD5] bg-white hover:border-[#B84A27] text-xs font-medium text-[#1C1917] cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#B84A27]" />
                        <span>Voir</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
