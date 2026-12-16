import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getOrganizationEntitlements } from "@/lib/tenant/entitlements";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    if (!membership?.organization_id) {
      return NextResponse.json({ error: "Acesso negado ao gabinete solicitado." }, { status: 403 });
    }

    const [entitlements, { data: govCtx }] = await Promise.all([
      getOrganizationEntitlements(membership.organization_id),
      supabase.rpc("get_chamber_governance_context", {
        p_org_id: membership.organization_id,
      }),
    ]);

    return NextResponse.json({
      success: true,
      ...entitlements,
      isActiveChamberPresident: Boolean(govCtx?.caller_is_active_president),
      canManageChamber: Boolean(govCtx?.caller_can_manage_chamber),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao consultar módulos contratados." },
      { status: 500 }
    );
  }
}
