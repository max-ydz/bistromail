"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Lock, MailSearch, ShieldCheck, UtensilsCrossed } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

function LoginCard() {
  const searchParams = useSearchParams();
  const errorParam = searchParams.get("error");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(
    errorParam === "unauthorized"
      ? "Cette adresse Gmail n'est pas autorisée à accéder à cet espace."
      : errorParam === "token_save_failed"
        ? "Connexion Google réussie, mais impossible d'enregistrer les jetons dans Supabase. Vérifiez SUPABASE_SERVICE_ROLE_KEY et la migration SQL 001_init.sql."
        : errorParam === "missing_provider_token"
          ? "Google n'a pas fourni de jeton Gmail. Assurez-vous d'accepter l'autorisation de lecture Gmail sur l'écran Google."
          : errorParam === "oauth_failed" || errorParam === "missing_code"
            ? "La connexion avec Google n'a pas pu aboutir. Veuillez réessayer."
            : null
  );

  async function handleGoogleLogin() {
    setErrorMsg(null);
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/auth/callback`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          scopes: "https://www.googleapis.com/auth/gmail.readonly",
          queryParams: {
            access_type: "offline",
            prompt: "consent",
          },
        },
      });
      if (error) {
        setErrorMsg(error.message);
        setLoading(false);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Impossible de démarrer la connexion Google."
      );
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-[#E6DFD5] rounded-[14px] shadow-[0_12px_36px_-12px_rgba(28,25,23,0.08)] p-7 sm:p-9">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-[10px] bg-[#F1ECE4] border border-[#E6DFD5] flex items-center justify-center text-[#B84A27]">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <span className="font-display text-xl font-semibold tracking-tight text-[#1C1917]">
              BistroMail
            </span>
            <p className="text-xs text-[#6B625B]">
              Mémoire intelligente de votre messagerie
            </p>
          </div>
        </div>

        <h1 className="font-display text-2xl sm:text-[28px] leading-tight font-semibold tracking-tight text-[#1C1917] mb-2">
          Retrouvez chaque facture et mail en quelques secondes
        </h1>
        <p className="text-sm leading-relaxed text-[#6B625B] mb-6">
          Connectez votre boîte Gmail pour poser vos questions à l&apos;oral ou à
          l&apos;écrit, consulter vos PDF fournisseurs et préparer vos exports
          comptables.
        </p>

        {errorMsg && (
          <div className="mb-5 rounded-[10px] border border-[#B84A27]/30 bg-[#B84A27]/8 px-4 py-3 text-sm text-[#9A3B1E]">
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="w-full flex items-center justify-center gap-3 rounded-[10px] bg-[#B84A27] hover:bg-[#9A3B1E] disabled:opacity-60 text-white font-medium py-3.5 px-5 transition-colors cursor-pointer shadow-sm"
        >
          <MailSearch className="w-5 h-5" />
          <span>
            {loading ? "Redirection vers Google..." : "Se connecter avec Google"}
          </span>
        </button>

        <div className="mt-6 pt-5 border-t border-[#E6DFD5] space-y-2.5 text-xs text-[#6B625B]">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#B84A27] shrink-0 mt-0.5" />
            <span>
              <strong>Lecture seule garantie :</strong> BistroMail ne peut
              jamais envoyer, modifier ou supprimer vos mails.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#6B625B] shrink-0 mt-0.5" />
            <span>
              Accès réservé uniquement à votre adresse Gmail autorisée (3
              derniers mois indexés automatiquement).
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center text-sm text-[#6B625B]">
          Chargement...
        </div>
      }
    >
      <LoginCard />
    </Suspense>
  );
}
