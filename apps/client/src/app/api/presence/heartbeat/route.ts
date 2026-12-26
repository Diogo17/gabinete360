import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      organizationId?: string;
      surface?: string;
    };
    const orgId =
      body.organizationId && UUID_REGEX.test(body.organizationId) ? body.organizationId : null;
    const surface = String(body.surface || "/dashboard").slice(0, 80);

    const ua = (req.headers.get("user-agent") || "").toLowerCase();
    const deviceLabel = /iphone|android.*mobile|mobile/.test(ua)
      ? "Smartphone"
      : /ipad|tablet|android/.test(ua)
        ? "Tablet"
        : "Desktop";

    const admin = getAdminSupabase() ?? supabase;

    let chamberId: string | null = null;
    if (orgId) {
      const { data: govData } = await supabase.rpc("get_chamber_governance_context", {
        p_org_id: orgId,
      });
      if (govData?.authorized && govData?.has_chamber && govData?.chamber?.id) {
        chamberId = String(govData.chamber.id);
      }
    }

    const councilorQuery = admin
      .from("chamber_councilors")
      .select("id, chamber_organization_id")
      .eq("user_id", user.id)
      .eq("is_voting_active", true)
      .is("deleted_at", null);

    if (chamberId) {
      councilorQuery.eq("chamber_organization_id", chamberId);
    }

    const { data: councilorRows } = await councilorQuery.limit(5);
    if (!councilorRows || councilorRows.length === 0) {
      return NextResponse.json({ ok: true, tracked: false });
    }

    const nowIso = new Date().toISOString();
    const upsertPayloads = councilorRows.map((c: any) => ({
      chamber_organization_id: c.chamber_organization_id,
      councilor_id: c.id,
      user_id: user.id,
      active_organization_id: orgId,
      active_surface: surface,
      device_label: deviceLabel,
      last_seen_at: nowIso,
    }));

    const { error } = await admin
      .from("chamber_councilor_presence")
      .upsert(upsertPayloads, { onConflict: "chamber_organization_id,councilor_id" });

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      tracked: true,
      councilorIds: councilorRows.map((c: any) => c.id),
      chamberIds: councilorRows.map((c: any) => c.chamber_organization_id),
      lastSeenAt: nowIso,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Erro ao registrar presença online." },
      { status: 500 }
    );
  }
}
