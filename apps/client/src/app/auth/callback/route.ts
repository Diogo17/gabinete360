import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

function sanitizeRedirectPath(nextPath: string | null): string {
  if (!nextPath) return "/";
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  return trimmed;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const nextPath = sanitizeRedirectPath(searchParams.get("next"));

  try {
    const supabase = await createClient();

    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        await supabase.rpc("activate_my_invited_memberships");
        return NextResponse.redirect(`${origin}${nextPath}`);
      }
    }

    if (tokenHash && type) {
      const { error } = await supabase.auth.verifyOtp({
        type,
        token_hash: tokenHash,
      });
      if (!error) {
        await supabase.rpc("activate_my_invited_memberships");
        return NextResponse.redirect(`${origin}${nextPath}`);
      }
    }
  } catch {
    // Falha redireciona com erro para a página de login
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
