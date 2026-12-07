"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp,
  FileText,
  History,
  Loader2,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  ChatMessageDTO,
  ConversationSummaryDTO,
  SourceReference,
} from "@/lib/types";

interface ChatWorkspaceProps {
  onOpenSource: (emailId: string, attachmentId?: string | null) => void;
  emailCount: number;
}

const SUGGESTED_QUESTIONS = [
  "Combien j'ai dépensé chez Metro le mois dernier ?",
  "Retrouve ma dernière facture PDF et donne-moi son montant exact",
  "Est-ce que le prix de l'huile ou du café a augmenté récemment ?",
  "Quelles factures restent à vérifier ou payer ce mois-ci ?",
];

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function renderFormattedText(content: string) {
  const lines = content.split("\n");
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={idx} className="h-2" />;
    }

    const formatInline = (text: string) => {
      const parts = text.split(/(\*\*[^*]+\*\*)/g);
      return parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return (
            <strong key={i} className="font-semibold text-[#1C1917]">
              {part.slice(2, -2)}
            </strong>
          );
        }
        return <span key={i}>{part}</span>;
      });
    };

    if (
      trimmed.startsWith("- ") ||
      trimmed.startsWith("• ") ||
      trimmed.startsWith("* ")
    ) {
      return (
        <div key={idx} className="flex items-start gap-2 pl-1">
          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[#B84A27] shrink-0" />
          <span className="leading-relaxed">
            {formatInline(trimmed.slice(2))}
          </span>
        </div>
      );
    }

    if (trimmed.startsWith("### ") || trimmed.startsWith("## ")) {
      return (
        <p key={idx} className="font-display font-semibold text-[#1C1917] pt-1">
          {trimmed.replace(/^#{2,3}\s+/, "")}
        </p>
      );
    }

    return (
      <p key={idx} className="leading-relaxed">
        {formatInline(line)}
      </p>
    );
  });
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

function formatEuroInline(val?: number | null): string | null {
  if (val === null || val === undefined) return null;
  return `${Number(val).toFixed(2).replace(".", ",")} €`;
}

const emptySubscribe = () => () => {};

function getSpeechSupportedSnapshot(): boolean {
  const win = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export function ChatWorkspace({ onOpenSource, emailCount }: ChatWorkspaceProps) {
  const [conversations, setConversations] = useState<ConversationSummaryDTO[]>(
    []
  );
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const speechSupported = useSyncExternalStore(
    emptySubscribe,
    getSpeechSupportedSnapshot,
    () => false
  );
  const [listening, setListening] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const tempCounterRef = useRef(0);

  const loadConversation = useCallback(async (targetConvId?: string | null) => {
    setLoadingHistory(true);
    setError(null);
    try {
      const qs = targetConvId
        ? `?conversationId=${encodeURIComponent(targetConvId)}`
        : "";
      const res = await fetch(`/api/chat${qs}`);
      if (!res.ok) return;
      const json = await res.json();
      setConversations(json.conversations ?? []);
      setConversationId(json.activeConversationId ?? null);
      setMessages(json.messages ?? []);
    } catch {
      // Silencieux au chargement initial
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/chat")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setConversations(json.conversations ?? []);
        setConversationId(json.activeConversationId ?? null);
        setMessages(json.messages ?? []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  function toggleVoice() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechCtor) return;

    const recognition = new SpeechCtor();
    recognition.lang = "fr-FR";
    recognition.interimResults = false;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      const chunks: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        chunks.push(event.results[i][0]?.transcript ?? "");
      }
      const spoken = chunks.join(" ").trim();
      if (spoken) {
        setInput((prev) => (prev ? `${prev} ${spoken}` : spoken));
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  async function refreshConversationsList() {
    try {
      const res = await fetch("/api/chat?conversationId=new");
      if (!res.ok) return;
      const json = await res.json();
      setConversations(json.conversations ?? []);
    } catch {
      // Ignore refresh error
    }
  }

  async function sendQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setError(null);
    setInput("");
    setSending(true);

    tempCounterRef.current += 1;
    const optimisticUser: ChatMessageDTO = {
      id: `temp-${tempCounterRef.current}`,
      role: "user",
      content: trimmed,
      sources: [],
      created_at: "",
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          message: trimmed,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Erreur lors de la réponse.");
      }

      if (json.conversationId) {
        setConversationId(json.conversationId);
      }
      if (json.message) {
        setMessages((prev) => [...prev, json.message as ChatMessageDTO]);
      }
      refreshConversationsList();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Une erreur s'est produite."
      );
    } finally {
      setSending(false);
    }
  }

  function startNewChat() {
    setConversationId(null);
    setMessages([]);
    setError(null);
    setMobileHistoryOpen(false);
  }

  async function handleSelectConversation(id: string) {
    setMobileHistoryOpen(false);
    if (id === conversationId) return;
    await loadConversation(id);
  }

  async function handleDeleteConversation(
    e: React.MouseEvent,
    id: string
  ) {
    e.stopPropagation();
    try {
      const res = await fetch(
        `/api/chat?conversationId=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );
      if (!res.ok) return;

      const remaining = conversations.filter((c) => c.id !== id);
      setConversations(remaining);

      if (conversationId === id) {
        if (remaining.length > 0) {
          await loadConversation(remaining[0].id);
        } else {
          setConversationId(null);
          setMessages([]);
        }
      }
    } catch {
      // Ignore delete error
    }
  }

  const historyListContent = (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-[#E6DFD5] flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#1C1917]">
          Historique des discussions
        </span>
        <button
          type="button"
          onClick={startNewChat}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#B84A27] hover:bg-[#9A3B1E] text-white text-xs font-medium transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nouveau</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {conversations.length === 0 ? (
          <p className="px-2 py-6 text-xs text-[#6B625B] text-center">
            Aucune discussion enregistrée pour l&apos;instant.
          </p>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === conversationId;
            return (
              <div
                key={conv.id}
                onClick={() => handleSelectConversation(conv.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    handleSelectConversation(conv.id);
                  }
                }}
                className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] text-left transition-colors cursor-pointer ${
                  isActive
                    ? "bg-[#F1ECE4] text-[#1C1917]"
                    : "text-[#6B625B] hover:bg-[#FAF8F5] hover:text-[#1C1917]"
                }`}
              >
                <div className="min-w-0 flex items-start gap-2">
                  <MessageSquare
                    className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                      isActive ? "text-[#B84A27]" : "text-[#6B625B]"
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{conv.title}</p>
                    <p className="text-[11px] text-[#6B625B]">
                      {formatShortDate(conv.updated_at)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => handleDeleteConversation(e, conv.id)}
                  title="Supprimer cette discussion"
                  aria-label="Supprimer cette discussion"
                  className="p-1 rounded-[6px] opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#6B625B] hover:text-[#9A3B1E] hover:bg-[#B84A27]/10 transition-opacity cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto w-full h-[calc(100vh-8.5rem)] sm:h-[calc(100vh-5.5rem)] flex gap-5">
      <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-white border border-[#E6DFD5] rounded-[10px] overflow-hidden shadow-[0_2px_10px_-4px_rgba(28,25,23,0.04)]">
        {historyListContent}
      </aside>

      {mobileHistoryOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 flex bg-[#1C1917]/40 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Historique des discussions"
        >
          <div className="w-72 max-w-[85vw] bg-white h-full border-r border-[#E6DFD5] flex flex-col">
            <div className="px-3 py-2.5 border-b border-[#E6DFD5] flex items-center justify-between">
              <span className="font-display font-semibold text-sm text-[#1C1917]">
                Discussions
              </span>
              <button
                type="button"
                onClick={() => setMobileHistoryOpen(false)}
                className="p-1.5 rounded-[6px] text-[#6B625B] hover:bg-[#F1ECE4]"
                aria-label="Fermer l'historique"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{historyListContent}</div>
          </div>
          <div
            className="flex-1"
            onClick={() => setMobileHistoryOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col h-full">
        <div className="flex items-center justify-between px-1 pb-3 gap-2">
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[#1C1917]">
              Assistant messagerie &amp; factures
            </h1>
            <p className="text-xs text-[#6B625B]">
              Recherche en direct dans votre boîte Gmail et lecture des PDF
              {emailCount > 0 ? ` · ${emailCount} mails en cache` : ""}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileHistoryOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-white border border-[#E6DFD5] text-xs font-medium text-[#1C1917] hover:bg-[#F1ECE4] transition-colors cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#B84A27]" />
              <span>Historique</span>
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={startNewChat}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-white border border-[#E6DFD5] text-xs font-medium text-[#1C1917] hover:bg-[#F1ECE4] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#B84A27]" />
                <span>Nouvelle question</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 space-y-5 pb-4">
          {loadingHistory ? (
            <div className="py-16 text-center text-sm text-[#6B625B]">
              Chargement de la conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="bg-white border border-[#E6DFD5] rounded-[10px] p-6 sm:p-8 shadow-[0_2px_12px_-4px_rgba(28,25,23,0.05)] mt-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-[6px] bg-[#F1ECE4] text-xs font-medium text-[#9A3B1E] mb-4">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Recherche en direct dans Gmail &amp; lecture PDF</span>
              </div>

              <h2 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] mb-2">
                Bonjour, que souhaitez-vous vérifier aujourd&apos;hui ?
              </h2>
              <p className="text-sm text-[#6B625B] leading-relaxed mb-6">
                Posez votre question simplement (à l&apos;écrit ou avec le micro).
                Je cherche directement dans votre boîte Gmail et j&apos;ouvre
                vos factures PDF ou photos pour vérifier chaque montant.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendQuestion(q)}
                    className="text-left p-3.5 rounded-[10px] border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F1ECE4] hover:border-[#B84A27]/40 transition-colors text-sm text-[#1C1917] leading-snug cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[85%] rounded-[10px] px-4 py-3 text-[15px] ${
                      isUser
                        ? "bg-[#1C1917] text-[#FAF8F5]"
                        : "bg-white border border-[#E6DFD5] text-[#1C1917] shadow-[0_2px_10px_-4px_rgba(28,25,23,0.05)]"
                    }`}
                  >
                    {isUser ? (
                      <p className="leading-relaxed whitespace-pre-wrap">
                        {msg.content}
                      </p>
                    ) : (
                      <div className="space-y-1.5 text-sm sm:text-[15px]">
                        {renderFormattedText(msg.content)}
                      </div>
                    )}
                  </div>

                  {!isUser && msg.sources && msg.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2 max-w-[95%]">
                      {msg.sources.map((src: SourceReference, i: number) => {
                        const amountStr = formatEuroInline(src.totalTtc);
                        const labelParts: string[] = [];
                        if (src.supplierName) {
                          labelParts.push(src.supplierName);
                        }
                        if (src.invoiceNumber) {
                          labelParts.push(`N° ${src.invoiceNumber}`);
                        }
                        if (amountStr) {
                          labelParts.push(amountStr);
                        }
                        const primaryLabel =
                          src.filename ||
                          src.subject ||
                          src.supplierName ||
                          "Document";

                        return (
                          <button
                            key={`${src.emailId}-${src.attachmentId ?? "em"}-${i}`}
                            type="button"
                            onClick={() =>
                              onOpenSource(src.emailId, src.attachmentId)
                            }
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[6px] bg-white border border-[#E6DFD5] hover:border-[#B84A27] hover:bg-[#FAF8F5] text-xs text-[#1C1917] transition-colors cursor-pointer shadow-2xs text-left"
                          >
                            {src.attachmentId ? (
                              <FileText className="w-3.5 h-3.5 text-[#B84A27] shrink-0" />
                            ) : (
                              <Mail className="w-3.5 h-3.5 text-[#6B625B] shrink-0" />
                            )}
                            <span className="font-medium truncate max-w-[200px]">
                              {primaryLabel}
                            </span>
                            {labelParts.length > 0 && (
                              <span className="text-[#9A3B1E] font-medium shrink-0">
                                · {labelParts.join(" · ")}
                              </span>
                            )}
                            {src.receivedAt && !labelParts.length && (
                              <span className="text-[#6B625B] shrink-0">
                                · {formatShortDate(src.receivedAt)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-start">
              <div className="bg-white border border-[#E6DFD5] rounded-[10px] px-4 py-3 text-sm text-[#6B625B] inline-flex items-center gap-2.5">
                <Loader2 className="w-4 h-4 animate-spin text-[#B84A27]" />
                <span>
                  Recherche en direct dans Gmail et lecture des factures PDF...
                </span>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-[10px] border border-[#B84A27]/30 bg-[#B84A27]/8 px-4 py-3 text-sm text-[#9A3B1E]">
              {error}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="pt-2 bg-[#FAF8F5]"
        >
          <div className="flex items-end gap-2 bg-white border border-[#E6DFD5] focus-within:border-[#B84A27] rounded-[10px] p-2 shadow-[0_4px_20px_-8px_rgba(28,25,23,0.1)] transition-colors">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendQuestion(input);
                }
              }}
              placeholder="Posez une question sur une facture, un montant ou un fournisseur..."
              className="flex-1 resize-none bg-transparent px-2.5 py-2 text-[15px] text-[#1C1917] placeholder:text-[#6B625B]/70 focus:outline-none max-h-32"
            />

            {speechSupported && (
              <button
                type="button"
                onClick={toggleVoice}
                title={
                  listening
                    ? "Arrêter la dictée vocale"
                    : "Dicter votre question à la voix"
                }
                className={`p-2.5 rounded-[6px] transition-colors cursor-pointer shrink-0 ${
                  listening
                    ? "bg-[#B84A27] text-white animate-pulse"
                    : "bg-[#F1ECE4] text-[#1C1917] hover:bg-[#E6DFD5]"
                }`}
                aria-label="Dictée vocale"
              >
                {listening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>
            )}

            <button
              type="submit"
              disabled={!input.trim() || sending}
              className="p-2.5 rounded-[6px] bg-[#B84A27] hover:bg-[#9A3B1E] disabled:opacity-40 text-white transition-colors cursor-pointer shrink-0"
              aria-label="Envoyer"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
