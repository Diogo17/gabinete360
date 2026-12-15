import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Perfil unificado CRM 360° do cidadão, isolado por organization_id do usuário autenticado.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: "ID de cidadão inválido." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const queryOrgId = req.nextUrl.searchParams.get("organizationId") || "";
    const cookieOrgId = req.cookies.get("gabinete360_org_id")?.value || "";
    const preferredOrgId = UUID_REGEX.test(queryOrgId)
      ? queryOrgId
      : UUID_REGEX.test(cookieOrgId)
        ? cookieOrgId
        : null;

    let membershipQuery = supabase
      .from("memberships")
      .select("organization_id")
      .eq("user_id", user.id)
      .eq("status", "active");

    if (preferredOrgId) {
      membershipQuery = membershipQuery.eq("organization_id", preferredOrgId);
    } else {
      membershipQuery = membershipQuery.order("created_at", { ascending: true });
    }

    const { data: membership } = await membershipQuery.limit(1).maybeSingle();

    if (!membership) {
      return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
    }

    const orgId = membership.organization_id;

    const { data: citizen, error: citizenError } = await supabase
      .from("citizens")
      .select("id, name, phone, email, neighborhood, created_at")
      .eq("id", id)
      .eq("organization_id", orgId)
      .maybeSingle();

    if (citizenError || !citizen) {
      return NextResponse.json({ error: "Cidadão não encontrado." }, { status: 404 });
    }

    const { data: demands } = await supabase
      .from("demands")
      .select("id, protocol, title, status, priority, created_at")
      .eq("organization_id", orgId)
      .eq("citizen_id", citizen.id)
      .order("created_at", { ascending: false })
      .limit(20);

    return NextResponse.json({
      success: true,
      citizen,
      demands: demands ?? [],
      metrics: {
        totalDemands: demands?.length ?? 0,
        openDemands:
          demands?.filter((d) => d.status !== "resolved" && d.status !== "closed").length ?? 0,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao carregar perfil CRM 360°." },
      { status: 500 }
    );
  }
}
