import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getClientIp } from "@/lib/rate-limit";

const ADMIN_ROLES = new Set(["parliamentarian", "chief_of_staff", "owner", "admin"]);
const UuidSchema = z.string().uuid("ID inválido.");

const AccessRequestSchema = z.object({
  organizationId: z.string().uuid("organizationId inválido."),
  justification: z
    .string()
    .trim()
    .min(10, "A justificativa legal deve conter pelo menos 10 caracteres.")
    .max(1000),
});

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminClient(url, key);
}

/**
 * Concede acesso temporário (2 horas) e auditado em `report_access_grants` e lê os autos via cliente RLS do usuário.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: reportId } = await context.params;
    if (!UuidSchema.safeParse(reportId).success) {
      return NextResponse.json({ error: "ID de denúncia inválido." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = await req.json();
    const parsed = AccessRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Justificativa inválida.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { organizationId, justification } = parsed.data;

    const { data: membership } = await supabase
      .from("memberships")
      .select("id, role, status")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!membership || !ADMIN_ROLES.has(membership.role)) {
      return NextResponse.json(
        { error: "Acesso negado: apenas o titular ou chefia pode desbloquear autos de denúncia." },
        { status: 403 }
      );
    }

    const adminDb = getServiceClient();
    if (!adminDb) {
      return NextResponse.json(
        { error: "Cofre de denúncias indisponível (SUPABASE_SERVICE_ROLE_KEY ausente)." },
        { status: 503 }
      );
    }

    const { data: reportExists } = await adminDb
      .from("reports")
      .select("id, organization_id")
      .eq("id", reportId)
      .eq("organization_id", organizationId)
      .maybeSingle();

    if (!reportExists) {
      return NextResponse.json({ error: "Denúncia não localizada neste gabinete." }, { status: 404 });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
    const clientIp = getClientIp(req.headers);

    const { error: grantErr } = await adminDb.from("report_access_grants").insert({
      organization_id: organizationId,
      report_id: reportId,
      user_id: user.id,
      purpose: `[IP ${clientIp}] ${justification}`,
      granted_by: user.id,
      granted_at: now.toISOString(),
      expires_at: expiresAt,
    });

    if (grantErr) {
      return NextResponse.json(
        { error: grantErr.message || "Falha ao registrar concessão auditada." },
        { status: 500 }
      );
    }

    // Lê via cliente autenticado (RLS active grant) para comprovar autorização
    const { data: unlockedReport, error: readErr } = await supabase
      .from("reports")
      .select("id, protocol_code, intake_mode, status, restricted_payload, created_at")
      .eq("id", reportId)
      .eq("organization_id", organizationId)
      .maybeSingle();

    if (readErr || !unlockedReport) {
      return NextResponse.json(
        { error: "Concessão registrada, mas leitura RLS não autorizada." },
        { status: 403 }
      );
    }

    return NextResponse.json({
      success: true,
      expiresAt,
      report: unlockedReport,
    });
  } catch {
    return NextResponse.json(
      { error: "Erro ao processar solicitação de acesso auditado." },
      { status: 500 }
    );
  }
}

/**
 * Revoga explicitamente o acesso temporário do usuário aos autos (`revoked_at`).
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: reportId } = await context.params;
    if (!UuidSchema.safeParse(reportId).success) {
      return NextResponse.json({ error: "ID de denúncia inválido." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const orgId = req.nextUrl.searchParams.get("organizationId") || "";
    if (!UuidSchema.safeParse(orgId).success) {
      return NextResponse.json({ error: "organizationId inválido." }, { status: 400 });
    }

    const adminDb = getServiceClient();
    if (!adminDb) {
      return NextResponse.json(
        { error: "Cofre de denúncias indisponível (SUPABASE_SERVICE_ROLE_KEY ausente)." },
        { status: 503 }
      );
    }

    await adminDb
      .from("report_access_grants")
      .update({ revoked_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("report_id", reportId)
      .eq("user_id", user.id)
      .is("revoked_at", null);

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Erro ao revogar acesso aos autos." }, { status: 500 });
  }
}
