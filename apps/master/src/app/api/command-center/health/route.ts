import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { findActiveMasterAdmin, getMasterCommandCenterMetrics } from "@/lib/auth/master-admin";

/**
 * Command Center (MASTER): retorna visão consolidada de saúde da plataforma
 * exclusivamente para administradores ativos da plataforma com MFA AAL2.
 */
export async function GET() {
  try {
    const userClient = await createClient();
    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const adminCheck = await findActiveMasterAdmin(user.id);
    if (!adminCheck.configured || !adminCheck.admin) {
      return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
    }

    const { data: aalData } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.currentLevel !== "aal2") {
      return NextResponse.json({ error: "AAL2_REQUIRED: MFA TOTP obrigatório." }, { status: 403 });
    }

    const metrics = await getMasterCommandCenterMetrics();

    return NextResponse.json({
      success: true,
      status: "healthy",
      timestamp: new Date().toISOString(),
      metrics,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao consultar Command Center." },
      { status: 500 }
    );
  }
}
