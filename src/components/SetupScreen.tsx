import { FileText, Settings, UtensilsCrossed } from "lucide-react";

interface SetupScreenProps {
  missingVars: string[];
}

export function SetupScreen({ missingVars }: SetupScreenProps) {
  return (
    <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl bg-white border border-[#E6DFD5] rounded-[14px] shadow-[0_12px_36px_-12px_rgba(28,25,23,0.08)] p-7 sm:p-9">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-[10px] bg-[#F1ECE4] border border-[#E6DFD5] flex items-center justify-center text-[#B84A27]">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917]">
              Configuration de BistroMail requise
            </h1>
            <p className="text-xs text-[#6B625B]">
              L&apos;application est prête, il reste à renseigner vos clés d&apos;accès.
            </p>
          </div>
        </div>

        <p className="text-sm text-[#6B625B] leading-relaxed mb-5">
          Copiez le fichier <code className="px-1.5 py-0.5 bg-[#F1ECE4] rounded text-[#1C1917]">.env.example</code> vers{" "}
          <code className="px-1.5 py-0.5 bg-[#F1ECE4] rounded text-[#1C1917]">.env.local</code> et renseignez les variables manquantes ci-dessous :
        </p>

        <div className="rounded-[10px] bg-[#FAF8F5] border border-[#E6DFD5] p-4 mb-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1917] mb-2.5">
            <Settings className="w-4 h-4 text-[#B84A27]" />
            <span>Variables manquantes</span>
          </div>
          <ul className="space-y-1.5">
            {missingVars.map((key) => (
              <li
                key={key}
                className="text-xs font-mono text-[#9A3B1E] bg-[#B84A27]/8 px-2.5 py-1.5 rounded-[6px]"
              >
                {key}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-start gap-2.5 rounded-[10px] bg-[#F1ECE4]/70 px-4 py-3 text-xs text-[#6B625B]">
          <FileText className="w-4 h-4 text-[#B84A27] shrink-0 mt-0.5" />
          <span>
            Consultez le fichier <strong>GUIDE_INSTALLATION.md</strong> à la
            racine du projet pour suivre les étapes pas à pas (Supabase, Google
            Cloud OAuth et clé Gemini API).
          </span>
        </div>
      </div>
    </div>
  );
}
