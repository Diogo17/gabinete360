"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PROVISIONING_STEPS = [
  "create_database_schema",
  "seed_core_roles",
  "configure_rls_policies",
  "allocate_modules",
  "generate_owner_invite",
  "verify_custom_domain",
] as const;

function sanitizeWhatsappBaseUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/* ==========================================================================
   PROVISIONAMENTO DE INQUILINOS
   ========================================================================== */
export async function triggerProvisioningJobAction(
  tenantId: string,
  jobType: "create" | "sync_entitlements" | "suspend" | "resume" | "close" | "rotate_integration"
) {
  if (!UUID_REGEX.test(tenantId)) {
    return { success: false as const, error: "Tenant inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PROVISIONING_EXECUTE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const nowIso = new Date().toISOString();

  const jobRes = await cpQuery<any>(adminClient, "tenant_provisioning_jobs", (t) =>
    t
      .insert({
        tenant_id: tenantId,
        job_type: jobType,
        status: "running",
        idempotency_key: `prov_${jobType}_${tenantId.slice(0, 8)}_${Date.now()}`,
        requested_by: admin.id,
        started_at: nowIso,
      })
      .select("*")
      .single()
  );

  if (jobRes.error || !jobRes.data) {
    return { success: false as const, error: jobRes.error?.message || "Erro ao disparar pipeline." };
  }

  const stepsPayload = PROVISIONING_STEPS.map((stepKey, idx) => ({
    job_id: jobRes.data.id,
    step_key: stepKey,
    status: idx === 0 ? "running" : "pending",
    attempt: 1,
    started_at: idx === 0 ? nowIso : null,
  }));

  await cpQuery(adminClient, "tenant_provisioning_steps", (t) => t.insert(stepsPayload));

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "provisioning.job.trigger",
    resourceType: "tenant_provisioning_jobs",
    resourceId: jobRes.data.id,
    tenantId,
    metadata: { job_type: jobType },
  });

  revalidatePath("/provisionamento");
  revalidatePath("/");
  return { success: true as const, data: jobRes.data };
}

export async function cancelOrDeleteProvisioningJobAction(
  jobId: string,
  mode: "cancel" | "delete"
) {
  if (!UUID_REGEX.test(jobId)) {
    return { success: false as const, error: "Job inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PROVISIONING_EXECUTE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  if (mode === "cancel") {
    const upd = await cpQuery<any>(adminClient, "tenant_provisioning_jobs", (t) =>
      t
        .update({
          status: "cancelled",
          finished_at: new Date().toISOString(),
          safe_error_summary: "Cancelado manualmente por operador Master",
        })
        .eq("id", jobId)
        .select("*")
        .maybeSingle()
    );
    if (upd.error || !upd.data) {
      return { success: false as const, error: upd.error?.message || "Job não localizado." };
    }
    await cpQuery(adminClient, "tenant_provisioning_steps", (t) =>
      t.update({ status: "skipped" }).eq("job_id", jobId).in("status", ["pending", "running"])
    );
  } else {
    const del = await cpQuery(adminClient, "tenant_provisioning_jobs", (t) =>
      t.delete().eq("id", jobId)
    );
    if (del.error) return { success: false as const, error: del.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: mode === "cancel" ? "provisioning.job.cancel" : "provisioning.job.delete",
    resourceType: "tenant_provisioning_jobs",
    resourceId: jobId,
  });

  revalidatePath("/provisionamento");
  revalidatePath("/");
  return { success: true as const };
}

/* ==========================================================================
   INCIDENTES DA PLATAFORMA
   ========================================================================== */
export async function createPlatformIncidentAction(input: {
  title: string;
  severity: "sev1" | "sev2" | "sev3" | "sev4";
  summary: string;
  tenantId?: string | null;
}) {
  if (input.title.trim().length < 4) {
    return { success: false as const, error: "Informe um título descritivo para o incidente." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const nowIso = new Date().toISOString();

  const res = await cpQuery<any>(adminClient, "platform_incidents", (t) =>
    t
      .insert({
        tenant_id: input.tenantId && UUID_REGEX.test(input.tenantId) ? input.tenantId : null,
        severity: input.severity,
        status: "open",
        title: input.title.trim(),
        summary_safe: input.summary.trim() || null,
        detected_at: nowIso,
        owner_admin_id: admin.id,
      })
      .select("*")
      .single()
  );

  if (res.error || !res.data) {
    return { success: false as const, error: res.error?.message || "Erro ao registrar incidente." };
  }

  await cpQuery(adminClient, "incident_events", (t) =>
    t.insert({
      incident_id: res.data.id,
      actor_admin_id: admin.id,
      event_type: "opened",
      note_safe: input.summary.trim() || input.title.trim(),
      occurred_at: nowIso,
    })
  );

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "incident.create",
    resourceType: "platform_incidents",
    resourceId: res.data.id,
    metadata: { severity: input.severity, title: input.title.trim() },
  });

  revalidatePath("/monitoramento");
  revalidatePath("/");
  return { success: true as const, data: res.data };
}

export async function updatePlatformIncidentAction(
  incidentId: string,
  input: {
    status: "open" | "investigating" | "mitigating" | "resolved" | "closed";
    severity?: "sev1" | "sev2" | "sev3" | "sev4";
    note?: string;
  }
) {
  if (!UUID_REGEX.test(incidentId)) return { success: false as const, error: "Incidente inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const nowIso = new Date().toISOString();
  const resolvedAt = input.status === "resolved" || input.status === "closed" ? nowIso : null;

  const res = await cpQuery<any>(adminClient, "platform_incidents", (t) =>
    t
      .update({
        status: input.status,
        ...(input.severity ? { severity: input.severity } : {}),
        resolved_at: resolvedAt,
      })
      .eq("id", incidentId)
      .select("*")
      .single()
  );

  if (res.error) return { success: false as const, error: res.error.message };

  await cpQuery(adminClient, "incident_events", (t) =>
    t.insert({
      incident_id: incidentId,
      actor_admin_id: admin.id,
      event_type: `status:${input.status}`,
      note_safe: input.note?.trim() || `Status alterado para ${input.status}`,
      occurred_at: nowIso,
    })
  );

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "incident.update",
    resourceType: "platform_incidents",
    resourceId: incidentId,
    metadata: { status: input.status },
  });

  revalidatePath("/monitoramento");
  revalidatePath("/");
  return { success: true as const, data: res.data };
}

export async function deletePlatformIncidentAction(incidentId: string) {
  if (!UUID_REGEX.test(incidentId)) return { success: false as const, error: "Incidente inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const del = await cpQuery(adminClient, "platform_incidents", (t) => t.delete().eq("id", incidentId));
  if (del.error) return { success: false as const, error: del.error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "incident.delete",
    resourceType: "platform_incidents",
    resourceId: incidentId,
  });

  revalidatePath("/monitoramento");
  revalidatePath("/");
  return { success: true as const };
}

/* ==========================================================================
   INFRAESTRUTURA WHATSAPP (NÓS, INSTÂNCIAS E FILA)
   ========================================================================== */
export async function listWhatsappInfrastructureAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [nodesRes, instRes, queueRes, orgsRes] = await Promise.all([
    adminClient.from("whatsapp_nodes").select("*").order("created_at", { ascending: true }),
    adminClient.from("whatsapp_instances").select("*").order("updated_at", { ascending: false }),
    adminClient
      .from("whatsapp_outbound_queue")
      .select("id, gabinete_id, phone, message_type, status, attempts, last_error, created_at")
      .order("created_at", { ascending: false })
      .limit(50),
    adminClient.from("organizations").select("id, name, slug"),
  ]);

  const orgMap = new Map((orgsRes.data ?? []).map((o: any) => [o.id, o]));

  return {
    success: true as const,
    data: {
      nodes: (nodesRes.data ?? []).map((n: any) => ({
        ...n,
        has_token: Boolean(n.global_token),
        global_token: undefined,
      })),
      instances: (instRes.data ?? []).map((inst: any) => ({
        ...inst,
        instance_token: undefined,
        qr_code: undefined,
        organization_name: orgMap.get(inst.gabinete_id)?.name || inst.gabinete_id,
      })),
      queue: queueRes.data ?? [],
    },
  };
}

export async function upsertWhatsappNodeAction(input: {
  id?: string;
  name: string;
  base_url: string;
  global_token?: string;
  max_instances: number;
  status: "active" | "draining" | "offline";
}) {
  const cleanUrl = sanitizeWhatsappBaseUrl(input.base_url);
  if (!cleanUrl || input.name.trim().length < 2) {
    return { success: false as const, error: "Informe nome válido e URL http(s) do nó Evolution." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const payload: Record<string, unknown> = {
    name: input.name.trim(),
    base_url: cleanUrl,
    max_instances: Math.max(1, Math.round(Number(input.max_instances) || 20)),
    status: input.status,
    updated_at: new Date().toISOString(),
  };
  if (input.global_token && input.global_token.trim().length > 0) {
    payload.global_token = input.global_token.trim();
  }

  if (!input.id && !payload.global_token) {
    return { success: false as const, error: "Informe o global_token da Evolution API para novo nó." };
  }

  const query =
    input.id && UUID_REGEX.test(input.id)
      ? adminClient.from("whatsapp_nodes").update(payload).eq("id", input.id).select("id, name, base_url, status, max_instances").single()
      : adminClient.from("whatsapp_nodes").insert(payload).select("id, name, base_url, status, max_instances").single();

  const { data, error } = await query;
  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: input.id ? "whatsapp_node.update" : "whatsapp_node.create",
    resourceType: "whatsapp_nodes",
    resourceId: data?.id,
    metadata: { name: input.name.trim(), base_url: cleanUrl, status: input.status },
  });

  revalidatePath("/monitoramento");
  return { success: true as const, data };
}

export async function deleteWhatsappNodeAction(nodeId: string) {
  if (!UUID_REGEX.test(nodeId)) return { success: false as const, error: "Nó inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const { error } = await adminClient.from("whatsapp_nodes").delete().eq("id", nodeId);
  if (error) return { success: false as const, error: error.message };

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "whatsapp_node.delete",
    resourceType: "whatsapp_nodes",
    resourceId: nodeId,
  });

  revalidatePath("/monitoramento");
  return { success: true as const };
}

export async function manageWhatsappInstanceAction(
  instanceId: string,
  action: "disconnect" | "delete"
) {
  if (!UUID_REGEX.test(instanceId)) return { success: false as const, error: "Instância inválida." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  if (action === "disconnect") {
    const { error } = await adminClient
      .from("whatsapp_instances")
      .update({ status: "disconnected", qr_code: null, pairing_code: null, updated_at: new Date().toISOString() })
      .eq("id", instanceId);
    if (error) return { success: false as const, error: error.message };
  } else {
    const { error } = await adminClient.from("whatsapp_instances").delete().eq("id", instanceId);
    if (error) return { success: false as const, error: error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: action === "disconnect" ? "whatsapp_instance.disconnect" : "whatsapp_instance.delete",
    resourceType: "whatsapp_instances",
    resourceId: instanceId,
  });

  revalidatePath("/monitoramento");
  return { success: true as const };
}

export async function manageWhatsappQueueItemAction(
  itemId: string,
  action: "retry" | "delete"
) {
  if (!UUID_REGEX.test(itemId)) return { success: false as const, error: "Item de fila inválido." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.MONITORING_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  if (action === "retry") {
    const { error } = await adminClient
      .from("whatsapp_outbound_queue")
      .update({ status: "pending", last_error: null, updated_at: new Date().toISOString() })
      .eq("id", itemId);
    if (error) return { success: false as const, error: error.message };
  } else {
    const { error } = await adminClient.from("whatsapp_outbound_queue").delete().eq("id", itemId);
    if (error) return { success: false as const, error: error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: action === "retry" ? "whatsapp_queue.retry" : "whatsapp_queue.delete",
    resourceType: "whatsapp_outbound_queue",
    resourceId: itemId,
  });

  revalidatePath("/monitoramento");
  return { success: true as const };
}

/* ==========================================================================
   LOGS CONSOLIDADOS DO SISTEMA (MASTER + OPERACIONAL + FILAS)
   ========================================================================== */
export async function listUnifiedLogsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.AUDIT_READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const [demandEventsRes, signatureEventsRes, reportGrantsRes, whatsappQueueRes, orgsRes] =
    await Promise.all([
      adminClient
        .from("demand_events")
        .select("id, organization_id, demand_id, event_type, from_status, to_status, note, created_at")
        .order("created_at", { ascending: false })
        .limit(80),
      adminClient
        .from("signature_audit_events")
        .select("id, organization_id, signature_request_id, event_type, timestamp, event_hash")
        .order("timestamp", { ascending: false })
        .limit(80),
      adminClient
        .from("report_access_grants")
        .select("id, organization_id, report_id, granted_by, justification, granted_at, expires_at, revoked_at")
        .order("granted_at", { ascending: false })
        .limit(50),
      adminClient
        .from("whatsapp_outbound_queue")
        .select("id, gabinete_id, phone, message_type, status, attempts, last_error, created_at")
        .order("created_at", { ascending: false })
        .limit(80),
      adminClient.from("organizations").select("id, name"),
    ]);

  const orgMap = new Map((orgsRes.data ?? []).map((o: any) => [o.id, o.name]));

  return {
    success: true as const,
    data: {
      demandEvents: (demandEventsRes.data ?? []).map((e: any) => ({
        ...e,
        organization_name: orgMap.get(e.organization_id) || e.organization_id,
      })),
      signatureEvents: (signatureEventsRes.data ?? []).map((e: any) => ({
        ...e,
        organization_name: orgMap.get(e.organization_id) || e.organization_id,
      })),
      reportGrants: (reportGrantsRes.data ?? []).map((e: any) => ({
        ...e,
        organization_name: orgMap.get(e.organization_id) || e.organization_id,
      })),
      whatsappQueue: (whatsappQueueRes.data ?? []).map((e: any) => ({
        ...e,
        organization_name: orgMap.get(e.gabinete_id) || e.gabinete_id,
      })),
    },
  };
}

/* ==========================================================================
   ACESSO JIT SUPORTE: REVOGAÇÃO & CONSUMO AUDITADO
   ========================================================================== */
export async function revokeSupportGrantAction(requestId: string) {
  if (!UUID_REGEX.test(requestId)) return { success: false as const, error: "Solicitação inválida." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.SUPPORT_JIT_APPROVE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const nowIso = new Date().toISOString();

  await cpQuery(adminClient, "support_access_requests", (t) =>
    t.update({ status: "revoked" }).eq("id", requestId)
  );

  const grantRes = await cpQuery<any>(adminClient, "support_access_grants", (t) =>
    t.update({ revoked_at: nowIso }).eq("request_id", requestId).select("*").maybeSingle()
  );

  if (grantRes.data?.id) {
    await cpQuery(adminClient, "support_access_events", (t) =>
      t.insert({
        grant_id: grantRes.data.id,
        actor_admin_id: admin.id,
        action: "grant_revoked",
        occurred_at: nowIso,
        request_id: `req_${randomUUID().slice(0, 12)}`,
      })
    );
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "support.jit.grant_revoked",
    resourceType: "support_access_requests",
    resourceId: requestId,
  });

  revalidatePath("/suporte");
  return { success: true as const };
}

export async function consumeSupportGrantAction(requestId: string) {
  if (!UUID_REGEX.test(requestId)) return { success: false as const, error: "Solicitação inválida." };
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.SUPPORT_JIT_REQUEST);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const now = new Date();
  const [reqRes, grantRes] = await Promise.all([
    cpQuery<any>(adminClient, "support_access_requests", (t) =>
      t.select("*").eq("id", requestId).maybeSingle()
    ),
    cpQuery<any>(adminClient, "support_access_grants", (t) =>
      t.select("*").eq("request_id", requestId).maybeSingle()
    ),
  ]);

  if (!reqRes.data || !grantRes.data) {
    return { success: false as const, error: "Concessão JIT não localizada." };
  }
  if (grantRes.data.revoked_at || reqRes.data.status === "revoked") {
    return { success: false as const, error: "Esta concessão JIT já foi revogada." };
  }
  if (new Date(grantRes.data.expires_at).getTime() <= now.getTime()) {
    await cpQuery(adminClient, "support_access_requests", (t) =>
      t.update({ status: "expired" }).eq("id", requestId)
    );
    return { success: false as const, error: "Esta concessão JIT expirou." };
  }

  const tenantRes = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
    t.select("id, slug, external_runtime_org_id").eq("id", reqRes.data.tenant_id).maybeSingle()
  );

  await cpQuery(adminClient, "support_access_events", (t) =>
    t.insert({
      grant_id: grantRes.data.id,
      actor_admin_id: admin.id,
      action: "support_session_entered",
      occurred_at: now.toISOString(),
      request_id: `req_${randomUUID().slice(0, 12)}`,
    })
  );

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "support.jit.session_consumed",
    resourceType: "support_access_grants",
    resourceId: grantRes.data.id,
    tenantId: reqRes.data.tenant_id,
    metadata: { scope: grantRes.data.grant_scope },
  });

  revalidatePath("/suporte");
  return {
    success: true as const,
    data: {
      orgId: tenantRes.data?.external_runtime_org_id || null,
      slug: tenantRes.data?.slug || "",
      scope: grantRes.data.grant_scope,
    },
  };
}

/* ==========================================================================
   DIAGNÓSTICO GLOBAL & CONFIGURAÇÕES DO SISTEMA
   ========================================================================== */
export async function getSystemDiagnosticsAction() {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const [nodesRes, tenantsRes, adminsRes, modulesRes] = await Promise.all([
    adminClient.from("whatsapp_nodes").select("id, name, base_url, status"),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) => t.select("id", { count: "exact", head: true })),
    cpQuery<any[]>(adminClient, "platform_admins", (t) =>
      t.select("id", { count: "exact", head: true }).eq("status", "active")
    ),
    cpQuery<any[]>(adminClient, "platform_modules", (t) =>
      t.select("id", { count: "exact", head: true }).eq("status", "active")
    ),
  ]);

  let geminiReachable = false;
  let geminiStatusLabel = "Chave GEMINI_API_KEY não configurada";
  if (process.env.GEMINI_API_KEY) {
    try {
      const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const probe = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}?key=${process.env.GEMINI_API_KEY}`,
        { cache: "no-store" }
      );
      geminiReachable = probe.ok;
      geminiStatusLabel = probe.ok
        ? `Modelo ${model} respondendo (HTTP ${probe.status})`
        : `Falha na sonda Gemini (HTTP ${probe.status})`;
    } catch {
      geminiStatusLabel = "Erro de rede ao sondar generativelanguage.googleapis.com";
    }
  }

  return {
    success: true as const,
    data: {
      operator: {
        id: admin.id,
        display_name: admin.display_name,
        email: admin.email,
        primaryRole: admin.primaryRole,
        permissions: admin.permissions,
      },
      environment: {
        nodeEnv: process.env.NODE_ENV || "development",
        demoMode: process.env.NEXT_PUBLIC_DEMO_MODE === "true",
        appUrl: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        supabaseConfigured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
        serviceRoleConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
        controlPlaneSchema: tenantsRes.schema,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        geminiReachable,
        geminiStatusLabel,
        whatsappWebhookConfigured: Boolean(process.env.WHATSAPP_WEBHOOK_SECRET),
        upstashRateLimitConfigured: Boolean(
          process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
        ),
      },
      summary: {
        totalTenants: tenantsRes.count ?? 0,
        activeAdmins: adminsRes.count ?? 0,
        activeModules: modulesRes.count ?? 0,
        whatsappNodes: nodesRes.data ?? [],
      },
    },
  };
}

export async function probeWhatsappNodeAction(nodeId: string) {
  if (!UUID_REGEX.test(nodeId)) {
    return { success: false as const, error: "ID de nó inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.READ);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient } = auth.ctx;
  const { data: node, error } = await adminClient
    .from("whatsapp_nodes")
    .select("id, name, base_url, status")
    .eq("id", nodeId)
    .maybeSingle();

  if (error || !node) {
    return { success: false as const, error: "Nó WhatsApp não localizado." };
  }

  const startedAt = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(node.base_url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    }).finally(() => clearTimeout(timer));
    const latencyMs = Date.now() - startedAt;
    return {
      success: true as const,
      data: {
        id: node.id,
        name: node.name,
        baseUrl: node.base_url,
        httpStatus: res.status,
        latencyMs,
        reachable: res.ok || res.status === 401 || res.status === 403 || res.status === 404,
        billingBlocked: res.status === 402,
      },
    };
  } catch (err: any) {
    return {
      success: true as const,
      data: {
        id: node.id,
        name: node.name,
        baseUrl: node.base_url,
        httpStatus: 0,
        latencyMs: Date.now() - startedAt,
        reachable: false,
        billingBlocked: false,
        errorDetail: err?.name === "AbortError" ? "Timeout (4s)" : "Host inacessível",
      },
    };
  }
}

export async function toggleWhatsappGlobalEntitlementAction(enabled: boolean) {
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.PLANS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const [modRes, tenantsRes] = await Promise.all([
    cpQuery<any>(adminClient, "platform_modules", (t) =>
      t.select("id, module_key").eq("module_key", "whatsapp").maybeSingle()
    ),
    cpQuery<any[]>(adminClient, "platform_tenants", (t) => t.select("id")),
  ]);

  const moduleRow = modRes.data;
  const tenants = tenantsRes.data ?? [];
  if (!moduleRow?.id) {
    return { success: false as const, error: "Módulo whatsapp não encontrado em platform_modules." };
  }

  if (tenants.length > 0) {
    const rows = tenants.map((t: any) => ({
      tenant_id: t.id,
      module_id: moduleRow.id,
      status: enabled ? "enabled" : "disabled",
      version: 1,
      updated_by: admin.id,
    }));
    const up = await cpQuery(adminClient, "tenant_module_entitlements", (t) =>
      t.upsert(rows, { onConflict: "tenant_id,module_id" })
    );
    if (up.error) {
      return { success: false as const, error: up.error.message };
    }
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "module.whatsapp_global_toggle",
    resourceType: "tenant_module_entitlements",
    resourceId: moduleRow.id,
    metadata: { enabled, affected_tenants: tenants.length },
  });

  revalidatePath("/monitoramento");
  revalidatePath("/planos");
  revalidatePath("/planos-modulos");
  return {
    success: true as const,
    affectedTenants: tenants.length,
    enabled,
  };
}
