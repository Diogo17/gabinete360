import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const ADMIN_ROLES = new Set(["parliamentarian", "chief_of_staff", "owner", "admin"]);
const UuidSchema = z.string().uuid("ID inválido.");

const PatchReportSchema = z.object({
  organizationId: z.string().uuid("organizationId inválido."),
  status: z.enum(["received", "triage", "under_review", "referred", "closed"]),
});

const DelegateGrantSchema = z.object({
  organizationId: z.string().uuid("organizationId inválido."),
  targetUserId: z.string().uuid("Usuário destinatário inválido."),
  purpose: z.string().trim().min(10, "Informe a finalidade legal (mín. 10 caracteres).").max(600),
});

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminClient(url, key);
}

/**
 * Atualiza o estágio de apuração de uma denúncia (restrito à liderança ativa).
 */
export async function PATCH(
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
    const parsed = PatchReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Status inválido.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { organizationId, status } = parsed.data;
    const { data: membership } = await supabase
      .from("memberships")
      .select("id, role")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!membership || !ADMIN_ROLES.has(membership.role)) {
      return NextResponse.json(
        { error: "Apenas o parlamentar ou chefia pode atualizar o status de apuração." },
        { status: 403 }
      );
    }

    const adminDb = getServiceClient();
    if (!adminDb) {
      return NextResponse.json(
        { error: "Cofre indisponível (SUPABASE_SERVICE_ROLE_KEY ausente)." },
        { status: 503 }
      );
    }

    const { data, error } = await adminDb
      .from("reports")
      .update({ status })
      .eq("id", reportId)
      .eq("organization_id", organizationId)
      .select("id, protocol_code, status")
      .maybeSingle();

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || "Denúncia não localizada neste gabinete." },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, report: data });
  } catch {
    return NextResponse.json({ error: "Erro ao atualizar status da denúncia." }, { status: 500 });
  }
}

/**
 * Concede acesso temporário (2 horas) a um integrante específico do gabinete para apuração.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: reportId } = await context.params;
    if (!UuidSchema.safeParse(reportId).success) {
      return NextResponse.json({ error: "ID inválido." }, { status: 400 });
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
    const parsed = DelegateGrantSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Dados inválidos." },
        { status: 400 }
      );
    }

    const { organizationId, targetUserId, purpose } = parsed.data;
    const { data: callerMem } = await supabase
      .from("memberships")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!callerMem || !ADMIN_ROLES.has(callerMem.role)) {
      return NextResponse.json(
        { error: "Apenas a liderança pode delegar acesso ao cofre de denúncias." },
        { status: 403 }
      );
    }

    const adminDb = getServiceClient();
    if (!adminDb) {
      return NextResponse.json({ error: "Cofre indisponível." }, { status: 503 });
    }

    const [{ data: targetMem }, { data: reportExists }] = await Promise.all([
      adminDb
        .from("memberships")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("user_id", targetUserId)
        .eq("status", "active")
        .maybeSingle(),
      adminDb
        .from("reports")
        .select("id")
        .eq("id", reportId)
        .eq("organization_id", organizationId)
        .maybeSingle(),
    ]);

    if (!targetMem) {
      return NextResponse.json(
        { error: "Usuário indicado não possui vínculo ativo neste gabinete." },
        { status: 400 }
      );
    }
    if (!reportExists) {
      return NextResponse.json({ error: "Denúncia não localizada." }, { status: 404 });
    }

    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const { data: grant, error } = await adminDb
      .from("report_access_grants")
      .insert({
        organization_id: organizationId,
        report_id: reportId,
        user_id: targetUserId,
        granted_by: user.id,
        purpose,
        expires_at: expiresAt,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, grant });
  } catch {
    return NextResponse.json({ error: "Erro ao delegar acesso auditado." }, { status: 500 });
  }
}
