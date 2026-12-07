import type { SupabaseClient } from "@supabase/supabase-js";
import { google } from "googleapis";
import { getAllowedEmails, getRequiredEnv } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type GmailReconnectReason =
  | "no_connection"
  | "missing_tokens"
  | "token_expired"
  | "refresh_failed";

export class GmailReconnectRequiredError extends Error {
  reason: GmailReconnectReason;

  constructor(
    message = "La connexion à Gmail a expiré. Veuillez reconnecter votre compte Google.",
    reason: GmailReconnectReason = "token_expired"
  ) {
    super(message);
    this.name = "GmailReconnectRequiredError";
    this.reason = reason;
  }
}

export function isEmailAllowed(email?: string | null): boolean {
  const allowed = getAllowedEmails();
  if (allowed.length === 0) {
    return true;
  }
  if (!email) {
    return false;
  }
  return allowed.includes(email.trim().toLowerCase());
}

export async function getAuthenticatedUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }
  if (!isEmailAllowed(user.email)) {
    return null;
  }
  return user;
}

export async function saveGoogleConnectionTokens(params: {
  userId: string;
  email: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresInSeconds?: number | null;
  userClient?: SupabaseClient;
}) {
  const safeSeconds =
    params.expiresInSeconds && params.expiresInSeconds >= 300
      ? Math.min(params.expiresInSeconds, 3500)
      : 3300;
  const expiresAt = new Date(Date.now() + safeSeconds * 1000).toISOString();

  const persistWithClient = async (client: SupabaseClient) => {
    const { data: existing } = await client
      .from("user_connections")
      .select("google_refresh_token")
      .eq("user_id", params.userId)
      .maybeSingle();

    const refreshToken =
      params.refreshToken || existing?.google_refresh_token || null;

    const { error } = await client.from("user_connections").upsert(
      {
        user_id: params.userId,
        email: params.email,
        google_access_token: params.accessToken ?? null,
        google_refresh_token: refreshToken,
        token_expires_at: expiresAt,
        needs_reconnect: false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

    if (error) {
      throw new Error(error.message);
    }
  };

  let adminError: string | null = null;
  try {
    const admin = createSupabaseAdminClient();
    await persistWithClient(admin);
    return;
  } catch (err) {
    adminError = err instanceof Error ? err.message : String(err);
    console.error("Échec sauvegarde user_connections via admin:", adminError);
  }

  if (params.userClient) {
    try {
      await persistWithClient(params.userClient);
      return;
    } catch (userErr) {
      const userError =
        userErr instanceof Error ? userErr.message : String(userErr);
      throw new Error(
        `Erreur sauvegarde connexion Google (admin: ${adminError}, user: ${userError})`
      );
    }
  }

  throw new Error(`Erreur sauvegarde connexion Google : ${adminError}`);
}

export async function markConnectionNeedsReconnect(userId: string) {
  const admin = createSupabaseAdminClient();
  await admin
    .from("user_connections")
    .update({
      needs_reconnect: true,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId);
}

export async function getValidGmailClient(userId: string) {
  const admin = createSupabaseAdminClient();
  const { data: conn, error } = await admin
    .from("user_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new GmailReconnectRequiredError(
      `Impossible de lire votre connexion Gmail (${error.message}).`,
      "no_connection"
    );
  }

  if (!conn) {
    throw new GmailReconnectRequiredError(
      "Aucune connexion Gmail enregistrée pour ce compte. Cliquez sur « Reconnecter Google ».",
      "no_connection"
    );
  }

  if (!conn.google_access_token && !conn.google_refresh_token) {
    await markConnectionNeedsReconnect(userId);
    throw new GmailReconnectRequiredError(
      "Google n'a pas renvoyé de jeton d'accès Gmail. Vérifiez que l'accès Gmail en lecture seule a bien été coché lors de la connexion Google.",
      "missing_tokens"
    );
  }

  if (conn.needs_reconnect) {
    throw new GmailReconnectRequiredError(
      "La connexion à Gmail a expiré. Veuillez reconnecter votre compte Google.",
      "token_expired"
    );
  }

  const oauth2Client = new google.auth.OAuth2(
    getRequiredEnv("GOOGLE_CLIENT_ID"),
    getRequiredEnv("GOOGLE_CLIENT_SECRET")
  );

  const expiresAtMs = conn.token_expires_at
    ? new Date(conn.token_expires_at).getTime()
    : 0;
  const isExpiringSoon = !conn.google_access_token || expiresAtMs - Date.now() < 120_000;

  if (!isExpiringSoon && conn.google_access_token) {
    oauth2Client.setCredentials({
      access_token: conn.google_access_token,
      refresh_token: conn.google_refresh_token ?? undefined,
    });
    return {
      oauth2Client,
      gmail: google.gmail({ version: "v1", auth: oauth2Client }),
      email: conn.email as string,
    };
  }

  if (!conn.google_refresh_token) {
    await markConnectionNeedsReconnect(userId);
    throw new GmailReconnectRequiredError(
      "Le jeton temporaire Gmail a expiré et aucun jeton de renouvellement n'est enregistré. Veuillez cliquer sur « Reconnecter Google ».",
      "missing_tokens"
    );
  }

  oauth2Client.setCredentials({
    refresh_token: conn.google_refresh_token,
  });

  try {
    const { credentials } = await oauth2Client.refreshAccessToken();
    if (!credentials.access_token) {
      await markConnectionNeedsReconnect(userId);
      throw new GmailReconnectRequiredError(
        "Google n'a pas renvoyé de nouveau jeton d'accès.",
        "refresh_failed"
      );
    }

    const nextExpiresAt = credentials.expiry_date
      ? new Date(credentials.expiry_date).toISOString()
      : new Date(Date.now() + 55 * 60 * 1000).toISOString();

    await admin
      .from("user_connections")
      .update({
        google_access_token: credentials.access_token,
        google_refresh_token:
          credentials.refresh_token ?? conn.google_refresh_token,
        token_expires_at: nextExpiresAt,
        needs_reconnect: false,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId);

    oauth2Client.setCredentials(credentials);

    return {
      oauth2Client,
      gmail: google.gmail({ version: "v1", auth: oauth2Client }),
      email: conn.email as string,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      message.includes("invalid_grant") ||
      message.includes("Token has been expired") ||
      message.includes("revoked")
    ) {
      await markConnectionNeedsReconnect(userId);
      throw new GmailReconnectRequiredError(
        "La connexion à Gmail a expiré. Veuillez reconnecter votre compte Google.",
        "token_expired"
      );
    }
    await markConnectionNeedsReconnect(userId);
    throw new GmailReconnectRequiredError(
      `Impossible de rafraîchir l'accès Gmail : ${message}`,
      "refresh_failed"
    );
  }
}
