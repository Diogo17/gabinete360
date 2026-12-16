"use server";

import { cookies, headers } from "next/headers";
import { assertPasswordSecurity } from "@gabinete360/types";
import { createClient } from "../supabase/server";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeRedirectPath(nextPath?: string | null): string {
  if (!nextPath) return "/";
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/login")) {
    return "/";
  }
  return trimmed;
}

export interface AuthActionResult {
  success: boolean;
  error?: string | null;
  message?: string;
  redirectTo?: string;
}

/**
 * Sign in user with email and password.
 */
export async function signInWithPassword(
  formData: FormData
): Promise<AuthActionResult> {
  const email = formData.get("email")?.toString().trim();
  const password = formData.get("password")?.toString();
  const redirectedFrom = sanitizeRedirectPath(formData.get("redirectedFrom")?.toString());

  if (!email || !password) {
    return { success: false, error: "Informe seu e-mail e senha institucional." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    return { success: false, error: error.message || "Credenciais inválidas." };
  }

  return { success: true, redirectTo: redirectedFrom };
}

/**
 * Sign in user with passwordless Magic Link (OTP).
 */
export async function signInWithOtp(
  email: string,
  redirectedFrom?: string | null
): Promise<AuthActionResult> {
  if (!email || !email.includes("@")) {
    return { success: false, error: "E-mail inválido." };
  }

  const headersList = await headers();
  const host = headersList.get("x-forwarded-host") || headersList.get("host");
  const proto = headersList.get("x-forwarded-proto") || (host?.includes("localhost") ? "http" : "https");
  const origin =
    (host ? `${proto}://${host}` : null) ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";

  const safeNext = sanitizeRedirectPath(redirectedFrom);
  const callbackUrl =
    safeNext && safeNext !== "/"
      ? `${origin}/auth/callback?next=${encodeURIComponent(safeNext)}`
      : `${origin}/auth/callback`;

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: callbackUrl,
    },
  });

  if (error) {
    return {
      success: false,
      error: error.message || "Erro ao despachar link de acesso.",
    };
  }

  return {
    success: true,
    message: "Link de acesso instantâneo enviado para seu e-mail institucional.",
  };
}

/**
 * Sign out current user.
 */
export async function signOut(): Promise<AuthActionResult> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  try {
    const cookieStore = await cookies();
    cookieStore.delete("gabinete360_org_id");
  } catch {}
  return { success: true, redirectTo: "/login" };
}

/**
 * Send password recovery email pointing back to /auth/callback -> /configuracoes.
 */
export async function requestPasswordReset(email: string) {
  const trimmedEmail = (email || "").trim().toLowerCase();
  if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return { error: "Informe um e-mail institucional válido." };
  }

  const supabase = await createClient();
  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");

  const redirectTo = `${baseUrl}/auth/callback?next=${encodeURIComponent("/configuracoes?security=password")}`;

  const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
    redirectTo,
  });

  if (error && (error as { status?: number }).status === 429) {
    return {
      error: "Muitas solicitações de redefinição em sequência. Aguarde alguns minutos.",
    };
  }

  return {
    success: true,
    message:
      "Se o e-mail estiver cadastrado, enviaremos um link para você cadastrar sua nova senha.",
  };
}

/**
 * Retrieve current authenticated session and user.
 */
export async function getCurrentSession() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return { session, user };
}

/**
 * Fetch active membership for current user in organization.
 */
export async function getCurrentMembership(organizationId?: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  let targetOrgId = organizationId;
  if (!targetOrgId) {
    try {
      const cookieStore = await cookies();
      const cookieOrg = cookieStore.get("gabinete360_org_id")?.value;
      if (cookieOrg && UUID_REGEX.test(cookieOrg)) {
        targetOrgId = cookieOrg;
      }
    } catch {
      // Ignora caso cookies não esteja acessível
    }
  }

  let query = supabase
    .from("memberships")
    .select("*, profile:profiles(*)")
    .eq("user_id", user.id)
    .eq("status", "active");

  if (targetOrgId) {
    const { data: targeted } = await query
      .eq("organization_id", targetOrgId)
      .limit(1)
      .maybeSingle();
    if (targeted) return targeted;
    if (organizationId) return null;
  }

  const { data, error } = await supabase
    .from("memberships")
    .select("*, profile:profiles(*)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data;
}

/**
 * Atualiza a senha do usuário autenticado aplicando validação de força e HaveIBeenPwned.
 */
export async function updateAuthenticatedPasswordAction(
  newPassword: string
): Promise<AuthActionResult> {
  const sec = await assertPasswordSecurity(newPassword);
  if (!sec.ok) {
    return {
      success: false,
      error: sec.error || "Senha rejeitada pela política de segurança.",
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) {
    return { success: false, error: error.message || "Falha ao atualizar senha." };
  }

  return { success: true };
}
