import type { SupabaseClient } from "@supabase/supabase-js";
import type { LegislativeHistoryAction, LegislativeHistoryEntityType } from "@gabinete360/types";

export interface RecordLegislativeHistoryInput {
  chamberOrganizationId: string;
  organizationId: string;
  sessionId?: string | null;
  entityType: LegislativeHistoryEntityType;
  entityId: string;
  entityLabel?: string | null;
  action: LegislativeHistoryAction;
  summary: string;
  reason?: string | null;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  actorIp?: string | null;
}

/**
 * Grava evento imutável em public.legislative_history_events usando o client administrativo.
 */
export async function recordLegislativeHistory(
  admin: SupabaseClient,
  input: RecordLegislativeHistoryInput
): Promise<void> {
  try {
    let actorName = input.actorName ?? null;
    let actorRole = input.actorRole ?? null;

    if (input.actorUserId && (!actorName || !actorRole)) {
      const [profileRes, memberRes] = await Promise.all([
        admin.from("profiles").select("display_name").eq("user_id", input.actorUserId).maybeSingle(),
        admin
          .from("memberships")
          .select("role")
          .eq("organization_id", input.organizationId)
          .eq("user_id", input.actorUserId)
          .eq("status", "active")
          .maybeSingle(),
      ]);
      if (!actorName) {
        actorName = (profileRes.data?.display_name as string | undefined) || null;
      }
      if (!actorRole) {
        actorRole = (memberRes.data?.role as string | undefined) || null;
      }
    }

    await admin.from("legislative_history_events").insert({
      chamber_organization_id: input.chamberOrganizationId,
      organization_id: input.organizationId,
      session_id: input.sessionId ?? null,
      entity_type: input.entityType,
      entity_id: input.entityId,
      entity_label: input.entityLabel ?? null,
      action: input.action,
      summary: input.summary,
      reason: input.reason?.trim() || null,
      before_snapshot: input.beforeSnapshot ?? null,
      after_snapshot: input.afterSnapshot ?? null,
      metadata: input.metadata ?? {},
      actor_user_id: input.actorUserId ?? null,
      actor_name: actorName,
      actor_role: actorRole,
      actor_ip: input.actorIp ?? null,
    });
  } catch (err) {
    console.warn("[legislative-history] Falha ao gravar evento de auditoria:", err);
  }
}

/**
 * Resolve o chamber_organization_id a partir de uma organização (Câmara ou Gabinete vinculado).
 */
export async function resolveChamberOrgId(
  admin: SupabaseClient,
  organizationId: string
): Promise<string> {
  const { data } = await admin
    .from("organizations")
    .select("id, kind, parent_chamber_org_id")
    .eq("id", organizationId)
    .maybeSingle();
  if (data?.kind === "individual" && data?.parent_chamber_org_id) {
    return String(data.parent_chamber_org_id);
  }
  return organizationId;
}
