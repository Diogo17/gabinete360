import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { randomInt } from "crypto";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const ADMIN_ROLES = new Set(["parliamentarian", "chief_of_staff", "owner", "admin"]);
const UuidSchema = z.string().uuid("organizationId inválido.");

const CreateReportSchema = z.object({
  organizationId: z.string().uuid("organizationId inválido."),
  intakeMode: z.enum(["anonymous", "identified"]).default("anonymous"),
  category: z
    .enum(["corrupcao", "desvio", "irregularidade", "assedio", "outros"])
    .default("irregularidade"),
  subject: z.string().trim().min(5, "Assunto deve ter ao menos 5 caracteres.").max(200),
  details: z.string().trim().min(10, "Relato deve ter ao menos 10 caracteres.").max(8000),
  reporterName: z.string().trim().max(150).optional(),
  reporterContact: z.string().trim().max(150).optional(),
});

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminClient(url, key);
}

/**
 * Lista denúncias segregadas sem jamais vazar conteúdo sigiloso sem concessão ativa em report_access_grants.
 * Assessores comuns sem grant recebem 0 linhas (OP-05).
 */
export async function GET(req: NextRequest) {
  try {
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

    const { data: membership } = await supabase
      .from("memberships")
      .select("id, role, status")
      .eq("organization_id", orgId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!membership) {
      return NextResponse.json({ error: "Acesso negado a este gabinete." }, { status: 403 });
    }

    // 1. Consulta RLS-enforced: só retorna autos para os quais o usuário JÁ possui grant ativo não expirado
    const { data: unlockedRows } = await supabase
      .from("reports")
      .select("id, protocol_code, intake_mode, status, restricted_payload, created_at")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false });

    const unlockedMap = new Map<string, any>();
    for (const row of unlockedRows ?? []) {
      unlockedMap.set(row.id, row);
    }

    // 2. Para titulares/chefia, lista também cabeçalhos protocolados aguardando desbloqueio auditado (sem conteúdo restrito)
    const isLeadership = ADMIN_ROLES.has(membership.role);
    const adminDb = isLeadership ? getServiceClient() : null;

    if (adminDb) {
      const [{ data: allHeaders }, { data: grantRows }] = await Promise.all([
        adminDb
          .from("reports")
          .select("id, protocol_code, intake_mode, status, restricted_payload, created_at")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(100),
        adminDb
          .from("report_access_grants")
          .select("id, report_id, user_id, granted_by, purpose, granted_at, expires_at, revoked_at")
          .eq("organization_id", orgId)
          .order("granted_at", { ascending: false })
          .limit(50),
      ]);

      const items = (allHeaders ?? []).map((row: any) => {
        const unlocked = unlockedMap.get(row.id);
        const payload = (row.restricted_payload || {}) as Record<string, unknown>;
        return {
          id: row.id,
          protocol_code: row.protocol_code,
          intake_mode: row.intake_mode,
          status: row.status,
          category: typeof payload.category === "string" ? payload.category : "outros",
          subject:
            typeof payload.subject === "string"
              ? payload.subject
              : "Denúncia protocolada sob sigilo",
          created_at: row.created_at,
          is_unlocked: Boolean(unlocked),
          unlocked_payload: unlocked ? unlocked.restricted_payload : null,
        };
      });

      return NextResponse.json({
        success: true,
        canRegisterAndRequest: true,
        reports: items,
        grantsAudit: grantRows ?? [],
      });
    }

    // Usuário sem privilégio de chefia vê somente denúncias que já possuem grant explícito vigente
    const grantedOnly = (unlockedRows ?? []).map((row: any) => {
      const payload = (row.restricted_payload || {}) as Record<string, unknown>;
      return {
        id: row.id,
        protocol_code: row.protocol_code,
        intake_mode: row.intake_mode,
        status: row.status,
        category: typeof payload.category === "string" ? payload.category : "outros",
        subject:
          typeof payload.subject === "string"
            ? payload.subject
            : "Denúncia protocolada sob sigilo",
        created_at: row.created_at,
        is_unlocked: true,
        unlocked_payload: row.restricted_payload,
      };
    });

    return NextResponse.json({
      success: true,
      canRegisterAndRequest: isLeadership,
      reports: grantedOnly,
    });
  } catch {
    return NextResponse.json(
      { error: "Erro ao consultar canal restrito de denúncias." },
      { status: 500 }
    );
  }
}

/**
 * Intake controlado de denúncia segregada via backend service_role (sem INSERT direto do cliente em `reports`).
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = await req.json();
    const parsed = CreateReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados da denúncia inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { organizationId, intakeMode, category, subject, details, reporterName, reporterContact } =
      parsed.data;

    const { data: membership } = await supabase
      .from("memberships")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!membership) {
      return NextResponse.json({ error: "Acesso negado a este gabinete." }, { status: 403 });
    }

    const adminDb = getServiceClient();
    if (!adminDb) {
      return NextResponse.json(
        { error: "Cofre de denúncias indisponível (SUPABASE_SERVICE_ROLE_KEY ausente)." },
        { status: 503 }
      );
    }

    const { data: workspace } = await adminDb
      .from("workspaces")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!workspace?.id) {
      return NextResponse.json({ error: "Workspace ativo não localizado." }, { status: 400 });
    }

    const protocolCode = `DEN-${new Date().getFullYear()}-${String(randomInt(1000, 9999))}`;
    // Em modo anônimo, nunca armazena dados identificadores do denunciante (OP / B2.9)
    const restrictedPayload: Record<string, unknown> = {
      category,
      subject,
      details,
      ...(intakeMode === "identified" && (reporterName || reporterContact)
        ? {
            reporter_name: reporterName || null,
            reporter_contact: reporterContact || null,
          }
        : {}),
    };

    const { data: created, error: insertErr } = await adminDb
      .from("reports")
      .insert({
        organization_id: organizationId,
        workspace_id: workspace.id,
        protocol_code: protocolCode,
        intake_mode: intakeMode,
        status: "received",
        restricted_payload: restrictedPayload,
      })
      .select("id, protocol_code, intake_mode, status, created_at")
      .single();

    if (insertErr || !created) {
      return NextResponse.json(
        { error: insertErr?.message || "Falha ao registrar denúncia." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      report: {
        ...created,
        category,
        subject,
        is_unlocked: false,
        unlocked_payload: null,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Erro ao processar registro de denúncia." },
      { status: 500 }
    );
  }
}
