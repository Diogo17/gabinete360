"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import { findActiveMasterAdmin, updateMasterAdminDisplayName } from "../auth/master-admin";

export interface UpdateMasterProfileInput {
  displayName: string;
  avatarUrl?: string;
}

export interface MasterProfileActionResult {
  success: boolean;
  error?: string | null;
  data?: any;
}

/**
 * Atualiza o nome de exibição e foto do administrador no Control Plane.
 */
export async function updateMasterAdminProfile(input: UpdateMasterProfileInput): Promise<MasterProfileActionResult> {
  try {
    const cleanName = input.displayName.trim();
    if (cleanName.length < 2) {
      return { success: false, error: "Nome de exibição deve ter ao menos 2 caracteres." };
    }

    const supabase = await createClient();
    const { data: { user }, error: authErr } = await supabase.auth.getUser();

    if (authErr || !user) {
      return { success: false, error: "Administrador não autenticado." };
    }

    const adminCheck = await findActiveMasterAdmin(user.id);
    if (!adminCheck.configured || !adminCheck.admin) {
      return { success: false, error: "Acesso negado: conta sem privilégio ativo de Master Admin." };
    }

    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel !== "aal2") {
      return { success: false, error: "AAL2_REQUIRED: Verificação MFA TOTP obrigatória." };
    }

    const { data, error } = await updateMasterAdminDisplayName(user.id, cleanName);

    if (error) {
      return { success: false, error: error.message };
    }

    // Atualiza metadados do auth.users
    await supabase.auth.updateUser({
      data: {
        display_name: cleanName,
        avatar_url: input.avatarUrl || null,
      },
    });

    revalidatePath("/administradores");
    revalidatePath("/dashboard");
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err.message || "Erro inesperado ao atualizar perfil administrativo." };
  }
}
