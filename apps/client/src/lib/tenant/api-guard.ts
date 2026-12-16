import { NextRequest, NextResponse } from "next/server";
import type { createClient } from "@/lib/supabase/server";
import { isOrganizationActive, requireModuleEnabled, type PlatformModuleKey } from "./entitlements";
import { isLeadershipRole } from "../rbac/roles";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ApiOrgGuardSuccess = {
  ok: true;
  user: { id: string; email?: string | null };
  organizationId: string;
  membership: { id: string; organization_id: string; role: string; status: string };
  isLeadership: boolean;
};

export type ApiOrgGuardFailure = {
  ok: false;
  response: NextResponse;
};

export async function requireApiOrgModule(params: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  req?: NextRequest;
  preferredOrgId?: string | null;
  moduleKey?: PlatformModuleKey;
  requireActiveMembership?: boolean;
  requireLeadership?: boolean;
}): Promise<ApiOrgGuardSuccess | ApiOrgGuardFailure> {
  const { supabase, req, preferredOrgId, moduleKey, requireActiveMembership = true, requireLeadership = false } = params;

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Não autorizado." }, { status: 401 }),
    };
  }

  const queryOrgId = req?.nextUrl.searchParams.get("organizationId") || "";
  const cookieOrgId = req?.cookies.get("gabinete360_org_id")?.value || "";
  const resolvedPreferredOrgId =
    preferredOrgId && UUID_REGEX.test(preferredOrgId)
      ? preferredOrgId
      : UUID_REGEX.test(queryOrgId)
        ? queryOrgId
        : UUID_REGEX.test(cookieOrgId)
          ? cookieOrgId
          : null;

  let membershipQuery = supabase
    .from("memberships")
    .select("id, organization_id, role, status")
    .eq("user_id", user.id)
    .eq("status", "active");

  if (resolvedPreferredOrgId) {
    membershipQuery = membershipQuery.eq("organization_id", resolvedPreferredOrgId);
  } else {
    membershipQuery = membershipQuery.order("created_at", { ascending: true });
  }

  const { data: membership } = await membershipQuery.limit(1).maybeSingle();

  if (!membership) {
    if (!requireActiveMembership) {
      return {
        ok: true,
        user: { id: user.id, email: user.email ?? null },
        organizationId: "",
        membership: { id: "", organization_id: "", role: "", status: "" },
        isLeadership: false,
      };
    }
    return {
      ok: false,
      response: NextResponse.json({ error: "Acesso negado a esta organização." }, { status: 403 }),
    };
  }

  const orgId = membership.organization_id as string;

  if (moduleKey) {
    const modCheck = await requireModuleEnabled(orgId, moduleKey);
    if (!modCheck.ok) {
      return {
        ok: false,
        response: NextResponse.json({ error: modCheck.error }, { status: modCheck.status }),
      };
    }
  } else {
    const statusCheck = await isOrganizationActive(orgId);
    if (!statusCheck.active) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Acesso suspenso ou assinatura inativa para esta organização." },
          { status: 403 }
        ),
      };
    }
  }

  let isLeadership = isLeadershipRole(membership.role);
  if (!isLeadership) {
    const { data: govCtx } = await supabase.rpc("get_chamber_governance_context", {
      p_org_id: orgId,
    });
    if (govCtx?.caller_is_active_president || govCtx?.caller_can_manage_chamber) {
      isLeadership = true;
    }
  }

  if (requireLeadership && !isLeadership) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Apenas a liderança ou Presidência ativa pode executar esta operação." },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    user: { id: user.id, email: user.email ?? null },
    organizationId: orgId,
    membership: {
      id: membership.id as string,
      organization_id: orgId,
      role: membership.role as string,
      status: membership.status as string,
    },
    isLeadership,
  };
}
