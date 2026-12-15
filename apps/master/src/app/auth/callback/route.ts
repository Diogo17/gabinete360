import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { randomUUID } from "crypto";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { cpQuery } from "@/lib/supabase/control-plane";

function sanitizeRedirectPath(nextPath: string | null): string {
  if (!nextPath) return "/master/mfa";
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/master/mfa";
  }
  return trimmed.startsWith("/master") ? trimmed : `/master${trimmed}`;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const nextPath = sanitizeRedirectPath(searchParams.get("next"));

  try {
    const supabase = await createClient();
    let authenticated = false;

    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) authenticated = true;
    } else if (tokenHash && type) {
      const { error } = await supabase.auth.verifyOtp({
        type,
        token_hash: tokenHash,
      });
      if (!error) authenticated = true;
    }

    if (authenticated) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user && process.env.SUPABASE_SERVICE_ROLE_KEY) {
        const adminClient = await createAdminClient();
        const existingRes = await cpQuery<any>(adminClient, "platform_admins", (t) =>
          t
            .select("id, status")
            .eq("auth_user_id", user.id)
            .maybeSingle()
        );

        if (existingRes.data?.id && existingRes.data.status === "invited") {
          await cpQuery(adminClient, "platform_admins", (t) =>
            t.update({ status: "active" }).eq("id", existingRes.data.id)
          );
          await cpQuery(adminClient, "platform_audit_events", (t) =>
            t.insert({
              actor_admin_id: existingRes.data.id,
              action: "admin.invite_accepted",
              resource_type: "platform_admin",
              resource_id: existingRes.data.id,
              request_id: `req_${randomUUID().slice(0, 12)}`,
              result: "success",
            })
          );
        }
      }

      return NextResponse.redirect(`${origin}${nextPath}`);
    }
  } catch {
    // Falha redireciona para o login Master
  }

  return NextResponse.redirect(`${origin}/master/login?error=auth_callback_failed`);
}
