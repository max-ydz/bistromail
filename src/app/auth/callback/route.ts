import { NextResponse } from "next/server";
import { isEmailAllowed, saveGoogleConnectionTokens } from "@/lib/auth";
import { getAppUrl } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const origin = getAppUrl(url.origin);

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.session || !data.user) {
    return NextResponse.redirect(`${origin}/login?error=oauth_failed`);
  }

  const email = data.user.email ?? "";
  if (!isEmailAllowed(email)) {
    await supabase.auth.signOut();
    return NextResponse.redirect(`${origin}/login?error=unauthorized`);
  }

  if (!data.session.provider_token && !data.session.provider_refresh_token) {
    console.warn("OAuth callback sans provider_token ni provider_refresh_token pour:", email);
    return NextResponse.redirect(`${origin}/login?error=missing_provider_token`);
  }

  try {
    await saveGoogleConnectionTokens({
      userId: data.user.id,
      email,
      accessToken: data.session.provider_token ?? null,
      refreshToken: data.session.provider_refresh_token ?? null,
      expiresInSeconds: data.session.expires_in ?? 3600,
      userClient: supabase,
    });
  } catch (err) {
    console.error("Erreur sauvegarde jetons Google:", err);
    return NextResponse.redirect(`${origin}/login?error=token_save_failed`);
  }

  return NextResponse.redirect(`${origin}/`);
}
