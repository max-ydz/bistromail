"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  LogOut,
  MessageSquareText,
  Receipt,
  RefreshCw,
  UtensilsCrossed,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { SyncStatusDTO } from "@/lib/types";
import { ChatWorkspace } from "@/components/ChatWorkspace";
import { DocumentDrawer } from "@/components/DocumentDrawer";
import { InvoicesDashboard } from "@/components/InvoicesDashboard";

interface AppShellProps {
  userEmail: string;
}

type ActiveTab = "chat" | "invoices";

export function AppShell({ userEmail }: AppShellProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ActiveTab>("chat");
  const [status, setStatus] = useState<SyncStatusDTO>({
    lastSyncAt: null,
    needsReconnect: false,
    emailCount: 0,
    invoiceCount: 0,
    attachmentCount: 0,
  });
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [drawerEmailId, setDrawerEmailId] = useState<string | null>(null);
  const [drawerAttachmentId, setDrawerAttachmentId] = useState<string | null>(
    null
  );

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/sync");
      if (!res.ok) return;
      const json = (await res.json()) as SyncStatusDTO;
      setStatus(json);
    } catch {
      // Silencieux au chargement initial
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/sync")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: SyncStatusDTO | null) => {
        if (!cancelled && json) {
          setStatus(json);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleReconnectGoogle() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        scopes: "https://www.googleapis.com/auth/gmail.readonly",
        queryParams: {
          access_type: "offline",
          prompt: "consent",
        },
      },
    });
  }

  async function handleSyncAll() {
    if (syncing) return;
    setSyncing(true);
    setSyncError(null);
    let totalProcessed = 0;

    try {
      for (let step = 0; step < 50; step += 1) {
        const res = await fetch("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchSize: 8 }),
        });

        const json = await res.json();
        if (!res.ok) {
          if (json.needsReconnect) {
            setStatus((prev) => ({ ...prev, needsReconnect: true }));
          }
          throw new Error(json.error || "Erreur de synchronisation.");
        }

        totalProcessed += json.processed ?? 0;
        const remaining = json.remaining ?? 0;
        setSyncProgress(
          remaining > 0
            ? `${totalProcessed} mails indexés (${remaining} restants)...`
            : `${totalProcessed} nouveaux mails indexés`
        );

        await fetchStatus();

        if (!json.hasMore || (json.processed ?? 0) === 0) {
          break;
        }
      }
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : "Synchronisation interrompue."
      );
    } finally {
      setSyncing(false);
      setTimeout(() => setSyncProgress(null), 4000);
    }
  }

  async function handleSignOut() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  function openSource(emailId: string, attachmentId?: string | null) {
    setDrawerEmailId(emailId);
    setDrawerAttachmentId(attachmentId ?? null);
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#1C1917]">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-[#E6DFD5]">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-[#F1ECE4] border border-[#E6DFD5] flex items-center justify-center text-[#B84A27]">
              <UtensilsCrossed className="w-4 h-4" />
            </div>
            <div>
              <span className="font-display text-lg font-semibold tracking-tight text-[#1C1917]">
                BistroMail
              </span>
              <p className="text-[11px] text-[#6B625B] hidden sm:block">
                {userEmail}
              </p>
            </div>
          </div>

          <nav className="hidden sm:flex items-center gap-1 bg-[#F1ECE4] p-1 rounded-[10px] border border-[#E6DFD5]">
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-[6px] text-sm font-medium transition-colors cursor-pointer ${
                activeTab === "chat"
                  ? "bg-white text-[#1C1917] shadow-2xs"
                  : "text-[#6B625B] hover:text-[#1C1917]"
              }`}
            >
              <MessageSquareText className="w-4 h-4 text-[#B84A27]" />
              <span>Assistant</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("invoices")}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-[6px] text-sm font-medium transition-colors cursor-pointer ${
                activeTab === "invoices"
                  ? "bg-white text-[#1C1917] shadow-2xs"
                  : "text-[#6B625B] hover:text-[#1C1917]"
              }`}
            >
              <Receipt className="w-4 h-4 text-[#B84A27]" />
              <span>Factures &amp; Dépenses</span>
              {status.invoiceCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-[6px] text-[11px] bg-[#F1ECE4] text-[#6B625B]">
                  {status.invoiceCount}
                </span>
              )}
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSyncAll}
              disabled={syncing || status.needsReconnect}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-[6px] border border-[#E6DFD5] bg-white hover:bg-[#F1ECE4] disabled:opacity-50 text-xs sm:text-sm font-medium text-[#1C1917] transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 text-[#B84A27] ${
                  syncing ? "animate-spin" : ""
                }`}
              />
              <span className="hidden xs:inline">
                {syncing ? "Indexation..." : "Synchroniser"}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              title="Se déconnecter"
              className="p-2 rounded-[6px] border border-[#E6DFD5] bg-white hover:bg-[#F1ECE4] text-[#6B625B] hover:text-[#1C1917] transition-colors cursor-pointer"
              aria-label="Se déconnecter"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {(status.needsReconnect || syncProgress || syncError) && (
        <div className="max-w-6xl mx-auto w-full px-4 pt-3 space-y-2">
          {status.needsReconnect && (
            <div className="rounded-[10px] border border-[#B84A27]/35 bg-[#B84A27]/8 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-[#9A3B1E]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {syncError ??
                    "La connexion à Gmail doit être renouvelée. Cliquez sur « Reconnecter Google » et cochez bien l'accès en lecture à Gmail."}
                </span>
              </div>
              <button
                type="button"
                onClick={handleReconnectGoogle}
                className="px-3.5 py-2 rounded-[6px] bg-[#B84A27] hover:bg-[#9A3B1E] text-white text-xs font-medium shrink-0 cursor-pointer"
              >
                Reconnecter Google
              </button>
            </div>
          )}

          {syncProgress && (
            <div className="rounded-[10px] border border-[#E6DFD5] bg-white px-4 py-2.5 text-xs text-[#6B625B]">
              {syncProgress}
            </div>
          )}

          {syncError && !status.needsReconnect && (
            <div className="rounded-[10px] border border-[#B84A27]/30 bg-[#B84A27]/8 px-4 py-2.5 text-xs text-[#9A3B1E]">
              {syncError}
            </div>
          )}
        </div>
      )}

      <main className="flex-1 px-4 pt-4 pb-20 sm:pb-6">
        {activeTab === "chat" ? (
          <ChatWorkspace
            onOpenSource={openSource}
            emailCount={status.emailCount}
          />
        ) : (
          <InvoicesDashboard onOpenSource={openSource} />
        )}
      </main>

      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#E6DFD5] grid grid-cols-2 h-14">
        <button
          type="button"
          onClick={() => setActiveTab("chat")}
          className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === "chat" ? "text-[#B84A27]" : "text-[#6B625B]"
          }`}
        >
          <MessageSquareText className="w-4 h-4" />
          <span>Assistant</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("invoices")}
          className={`flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === "invoices" ? "text-[#B84A27]" : "text-[#6B625B]"
          }`}
        >
          <Receipt className="w-4 h-4" />
          <span>Factures</span>
        </button>
      </nav>

      <DocumentDrawer
        emailId={drawerEmailId}
        initialAttachmentId={drawerAttachmentId}
        onClose={() => {
          setDrawerEmailId(null);
          setDrawerAttachmentId(null);
        }}
      />
    </div>
  );
}
