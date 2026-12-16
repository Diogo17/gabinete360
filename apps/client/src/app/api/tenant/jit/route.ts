import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const JIT_COOKIE_NAME = "gabinete360_jit_grant";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminClient(url, serviceKey);
}

async function resolveVerifiedJitSession(grantId: string, userId: string) {
  const adminDb = getAdminClient();
  if (!adminDb || !UUID_REGEX.test(grantId)) return null;

  const { data: adminRow } = await adminDb
    .schema("control_plane")
    .from("platform_admins")
    .select("id, auth_user_id, display_name, status")
    .eq("auth_user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (!adminRow?.id) return null;

  const { data: grantRow } = await adminDb
    .schema("control_plane")
    .from("support_access_grants")
    .select("id, request_id, grant_scope, expires_at, revoked_at")
    .eq("id", grantId)
    .is("revoked_at", null)
    .maybeSingle();

  if (!grantRow?.id || new Date(grantRow.expires_at).getTime() <= Date.now()) {
    return null;
  }

  const { data: reqRow } = await adminDb
    .schema("control_plane")
    .from("support_access_requests")
    .select("id, tenant_id, requested_by, approved_by, purpose, status")
    .eq("id", grantRow.request_id)
    .eq("status", "approved")
    .maybeSingle();

  if (!reqRow?.id) return null;

  // Apenas o solicitante autorizado (ou operador Master distinto quando elegível) assume o grant
  if (reqRow.requested_by !== adminRow.id && reqRow.approved_by === adminRow.id) {
    return null;
  }

  const { data: tenantRow } = await adminDb
    .schema("control_plane")
    .from("platform_tenants")
    .select("id, name, slug, external_runtime_org_id")
    .eq("id", reqRow.tenant_id)
    .maybeSingle();

  let orgId = (tenantRow?.external_runtime_org_id as string | null) || null;
  let orgSlug = (tenantRow?.slug as string | null) || null;
  if (!orgId && tenantRow?.id) {
    const { data: orgRow } = await adminDb
      .from("organizations")
      .select("id, slug")
      .eq("platform_tenant_id", tenantRow.id)
      .limit(1)
      .maybeSingle();
    orgId = (orgRow?.id as string | null) || null;
    orgSlug = (orgRow?.slug as string | null) || orgSlug;
  }

  return {
    adminDb,
    adminId: adminRow.id as string,
    grantId: grantRow.id as string,
    requestId: reqRow.id as string,
    tenantId: reqRow.tenant_id as string,
    tenantName: (tenantRow?.name as string) || "Inquilino",
    organizationId: orgId,
    organizationSlug: orgSlug,
    scope: String(grantRow.grant_scope || "read_diagnostics"),
    purpose: String(reqRow.purpose || ""),
    expiresAt: String(grantRow.expires_at),
  };
}

export async function GET(req: NextRequest) {
  try {
    const grantId = req.cookies.get(JIT_COOKIE_NAME)?.value || "";
    if (!UUID_REGEX.test(grantId)) {
      return NextResponse.json({ active: false });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ active: false });

    const session = await resolveVerifiedJitSession(grantId, user.id);
    if (!session) {
      const res = NextResponse.json({ active: false });
      res.cookies.delete(JIT_COOKIE_NAME);
      return res;
    }

    return NextResponse.json({
      active: true,
      grantId: session.grantId,
      tenantId: session.tenantId,
      tenantName: session.tenantName,
      organizationId: session.organizationId,
      organizationSlug: session.organizationSlug,
      scope: session.scope,
      purpose: session.purpose,
      expiresAt: session.expiresAt,
    });
  } catch {
    return NextResponse.json({ active: false });
  }
}

const ActivateJitSchema = z.object({
  grantId: z.string().uuid("grantId inválido."),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Faça login para iniciar a sessão de suporte JIT." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = ActivateJitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Token JIT inválido." }, { status: 400 });
    }

    const session = await resolveVerifiedJitSession(parsed.data.grantId, user.id);
    if (!session) {
      return NextResponse.json(
        { error: "Sessão JIT inexistente, revogada, expirada ou não vinculada a este operador Master." },
        { status: 403 }
      );
    }

    await session.adminDb.schema("control_plane").from("support_access_events").insert({
      grant_id: session.grantId,
      actor_admin_id: session.adminId,
      action: "support_client_context_attached",
      occurred_at: new Date().toISOString(),
      request_id: `cli_${randomUUID().slice(0, 12)}`,
    });

    const maxAgeSec = Math.max(
      60,
      Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000)
    );
    const res = NextResponse.json({
      active: true,
      grantId: session.grantId,
      tenantId: session.tenantId,
      tenantName: session.tenantName,
      organizationId: session.organizationId,
      organizationSlug: session.organizationSlug,
      scope: session.scope,
      purpose: session.purpose,
      expiresAt: session.expiresAt,
    });
    res.cookies.set(JIT_COOKIE_NAME, session.grantId, {
      httpOnly: true,
      sameSite: "lax",
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: maxAgeSec,
    });
    if (session.organizationId) {
      res.cookies.set("gabinete360_org_id", session.organizationId, {
        sameSite: "lax",
        secure: req.nextUrl.protocol === "https:",
        path: "/",
        maxAge: maxAgeSec,
      });
    }
    return res;
  } catch {
    return NextResponse.json({ error: "Falha ao validar concessão de suporte JIT." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const grantId = req.cookies.get(JIT_COOKIE_NAME)?.value || "";
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user && UUID_REGEX.test(grantId)) {
      const session = await resolveVerifiedJitSession(grantId, user.id);
      if (session) {
        await session.adminDb.schema("control_plane").from("support_access_events").insert({
          grant_id: session.grantId,
          actor_admin_id: session.adminId,
          action: "support_session_ended",
          occurred_at: new Date().toISOString(),
          request_id: `end_${randomUUID().slice(0, 12)}`,
        });
      }
    }

    const res = NextResponse.json({ active: false });
    res.cookies.delete(JIT_COOKIE_NAME);
    return res;
  } catch {
    const res = NextResponse.json({ active: false });
    res.cookies.delete(JIT_COOKIE_NAME);
    return res;
  }
}
