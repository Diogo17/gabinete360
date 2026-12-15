"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { randomUUID } from "crypto";
import { createAdminClient, createClient } from "../supabase/server";
import { cpQuery } from "../supabase/control-plane";
import {
  findActiveMasterAdmin,
  updateMasterAdminLastLogin,
  type ActiveMasterAdmin,
} from "./master-admin";

function sanitizeMasterRedirectPath(nextPath?: string | null): string {
  if (!nextPath) return "/";
  const trimmed = nextPath.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/login") ||
    trimmed.startsWith("/mfa") ||
    trimmed.startsWith("/auth")
  ) {
    return "/";
  }
  return trimmed;
}

async function auditAuthEvent(params: {
  actorAdminId?: string | null;
  action: string;
  result: "success" | "denied" | "failure";
  reason?: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
    const adminClient = await createAdminClient();
    await cpQuery(adminClient, "platform_audit_events", (t) =>
      t.insert({
        actor_admin_id: params.actorAdminId || null,
        action: params.action,
        resource_type: "master_auth",
        request_id: `req_${randomUUID().slice(0, 12)}`,
        result: params.result,
        reason: params.reason || null,
        metadata_minimized: params.metadata || {},
      })
    );
  } catch {
    // Auditoria best-effort no fluxo de autenticação
  }
}

export interface MasterAuthResult {
  success: boolean;
  requiresMfa?: boolean;
  needsEnrollment?: boolean;
  error?: string | null;
  message?: string;
}

/**
 * Enroll a new TOTP MFA factor for the authenticated Master Admin.
 */
export async function enrollMasterMfa(): Promise<{
  success: boolean;
  qrCode?: string;
  secret?: string;
  factorId?: string;
  alreadyEnrolled?: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Sessão expirada. Faça login novamente." };
  }

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedFactor = factors?.totp?.find((f) => f.status === "verified");
  if (verifiedFactor) {
    return {
      success: false,
      alreadyEnrolled: true,
      error: "Seu autenticador TOTP já está ativo. Insira o código de 6 dígitos ou solicite o reset MFA a um Super Admin.",
    };
  }

  for (const unverified of factors?.totp ?? []) {
    if (unverified.status !== "verified") {
      await supabase.auth.mfa.unenroll({ factorId: unverified.id }).catch(() => {});
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Gabinete 360 Master (${Date.now()})`,
  });

  if (error || !data) {
    return { success: false, error: error?.message || "Erro ao iniciar configuração MFA." };
  }

  return {
    success: true,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
    factorId: data.id,
  };
}

/**
 * Platform Master Admin login with email and password.
 */
export async function adminLogin(formData: FormData): Promise<MasterAuthResult> {
  const email = formData.get("email")?.toString().trim();
  const password = formData.get("password")?.toString();
  const redirectedFrom = sanitizeMasterRedirectPath(formData.get("redirectedFrom")?.toString());

  if (!email || !password) {
    return { success: false, error: "Informe credenciais de administrador." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data?.user) {
    await auditAuthEvent({
      action: "admin.login_step1_password",
      result: "failure",
      reason: error?.message || "Credenciais inválidas",
      metadata: { email },
    });
    return {
      success: false,
      error: error?.message || "Acesso administrativo negado.",
    };
  }

  const adminCheck = await findActiveMasterAdmin(data.user.id);
  if (!adminCheck.configured) {
    await supabase.auth.signOut();
    return {
      success: false,
      error: "Control Plane sem SUPABASE_SERVICE_ROLE_KEY configurada no servidor.",
    };
  }

  if (!adminCheck.admin) {
    await auditAuthEvent({
      action: "admin.login_step1_password",
      result: "denied",
      reason: "Usuário não possui perfil ativo em platform_admins",
      metadata: { email, auth_user_id: data.user.id },
    });
    await supabase.auth.signOut();
    return {
      success: false,
      error: "Acesso negado: conta autenticada não possui perfil ativo em platform_admins.",
    };
  }

  await auditAuthEvent({
    actorAdminId: adminCheck.admin.id,
    action: "admin.login_step1_password",
    result: "success",
    metadata: { email: adminCheck.admin.email },
  });

  // Redirect to MFA step 2 challenge (verificação real via Supabase AAL2)
  if (redirectedFrom && redirectedFrom !== "/") {
    redirect(`/mfa?redirectedFrom=${encodeURIComponent(redirectedFrom)}`);
  }
  redirect("/mfa");
}

/**
 * Verify TOTP 6-digit MFA challenge code.
 */
export async function verifyMfa(code: string, redirectedFrom?: string | null): Promise<MasterAuthResult> {
  const sanitizedCode = code.trim().replace(/\s+/g, "");

  if (!sanitizedCode || sanitizedCode.length !== 6 || !/^\d{6}$/.test(sanitizedCode)) {
    return { success: false, error: "Código TOTP inválido. Digite 6 dígitos numéricos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Try verifying with Supabase MFA if factors exist
  if (user) {
    const adminCheck = await findActiveMasterAdmin(user.id);
    const { data: factors, error: listErr } = await supabase.auth.mfa.listFactors();
    if (listErr) {
      return { success: false, error: "Erro ao consultar fatores MFA do usuário." };
    }
    const totpFactor =
      factors?.totp?.find((f) => f.status === "verified") ||
      factors?.totp?.[0] ||
      factors?.all?.find((f) => f.factor_type === "totp");

    if (totpFactor) {
      const challenge = await supabase.auth.mfa.challenge({
        factorId: totpFactor.id,
      });

      if (challenge.error) {
        return { success: false, error: challenge.error.message || "Erro ao gerar desafio MFA." };
      }

      const verifyRes = await supabase.auth.mfa.verify({
        factorId: totpFactor.id,
        challengeId: challenge.data.id,
        code: sanitizedCode,
      });

      if (verifyRes.error) {
        await auditAuthEvent({
          actorAdminId: adminCheck.admin?.id,
          action: "admin.mfa_verify",
          result: "failure",
          reason: "Código TOTP inválido ou expirado",
        });
        return { success: false, error: "Código TOTP inválido ou expirado." };
      }

      if (adminCheck.admin) {
        await updateMasterAdminLastLogin(adminCheck.admin.id);
        await auditAuthEvent({
          actorAdminId: adminCheck.admin.id,
          action: "admin.mfa_verified",
          result: "success",
          metadata: { factor_id: totpFactor.id },
        });
      }
    } else {
      // Usuário autenticado sem fator TOTP cadastrado — precisa configurar QR Code
      return {
        success: false,
        needsEnrollment: true,
        error: "MFA ainda não configurado. Clique em 'Configurar Autenticador (QR Code)' abaixo para vincular seu aplicativo.",
      };
    }
  } else {
    // Sem sessão Supabase ativa — login necessário
    return { success: false, error: "Sessão expirada. Faça login novamente." };
  }

  // Set verified AAL2 cookie
  const cookieStore = await cookies();
  cookieStore.set("master_mfa_verified", "true", {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 3600 * 8,
  });

  redirect(sanitizeMasterRedirectPath(redirectedFrom));
}

/**
 * Admin Sign Out.
 */
export async function adminSignOut(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    const adminCheck = await findActiveMasterAdmin(user.id);
    if (adminCheck.admin) {
      await auditAuthEvent({
        actorAdminId: adminCheck.admin.id,
        action: "admin.logout",
        result: "success",
      });
    }
  }
  await supabase.auth.signOut();

  const cookieStore = await cookies();
  cookieStore.delete("master_admin_auth");
  cookieStore.delete("master_mfa_verified");

  redirect("/login");
}

/**
 * Retrieve master admin session and real Supabase AAL2 verification state.
 */
export async function getMasterAdminSession(): Promise<{
  user: any;
  admin: ActiveMasterAdmin | null;
  mfaVerified: boolean;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { user: null, admin: null, mfaVerified: false };
  }

  const adminCheck = await findActiveMasterAdmin(user.id);
  if (!adminCheck.configured || !adminCheck.admin) {
    return { user, admin: null, mfaVerified: false };
  }

  const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const mfaVerified = aalData?.currentLevel === "aal2";

  return {
    user,
    admin: adminCheck.admin,
    mfaVerified,
  };
}
