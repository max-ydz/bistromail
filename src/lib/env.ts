export interface ConfigStatus {
  configured: boolean;
  missing: string[];
}

const REQUIRED_ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
] as const;

export function getConfigStatus(): ConfigStatus {
  const missing = REQUIRED_ENV_KEYS.filter((key) => {
    const val = process.env[key];
    return !val || val.trim() === "";
  });
  return {
    configured: missing.length === 0,
    missing: [...missing],
  };
}

export function isAppConfigured(): boolean {
  return getConfigStatus().configured;
}

export function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(`Variable d'environnement manquante : ${name}`);
  }
  return value.trim();
}

export function getLookbackDays(): number {
  const parsed = Number.parseInt(process.env.SYNC_LOOKBACK_DAYS ?? "90", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 90;
  }
  return Math.min(parsed, 365);
}

export function getAllowedEmails(): string[] {
  const raw = process.env.ALLOWED_EMAILS ?? "";
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function getAppUrl(fallbackOrigin?: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (fallbackOrigin) {
    return fallbackOrigin.replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}
