"use server";

import { revalidatePath } from "next/cache";
import dns from "node:dns/promises";
import { cpQuery, requireVerifiedMasterContext } from "../supabase/control-plane";
import { MASTER_PERMISSIONS, logPlatformAuditEvent } from "../rbac";
import {
  deleteOperationalOrganizationCascade,
  syncOrganizationOperationalStatus,
} from "./provision-helpers";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function archiveOrDeleteTenantAction(
  tenantId: string,
  mode: "archive" | "hard_delete",
  confirmSlug?: string
) {
  if (!UUID_REGEX.test(tenantId)) {
    return { success: false as const, error: "Identificador de tenant inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const tenantRes = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
    t.select("*").eq("id", tenantId).maybeSingle()
  );

  if (tenantRes.error || !tenantRes.data) {
    return { success: false as const, error: "Cliente (tenant) não localizado." };
  }

  const tenant = tenantRes.data;
  const nowIso = new Date().toISOString();

  if (mode === "archive") {
    const upd = await cpQuery<any>(adminClient, "platform_tenants", (t) =>
      t
        .update({
          status: "archived",
          lifecycle_state: "archived",
          updated_at: nowIso,
        })
        .eq("id", tenantId)
        .select("*")
        .single()
    );

    if (upd.error) {
      return { success: false as const, error: upd.error.message };
    }

    if (tenant.external_runtime_org_id) {
      await syncOrganizationOperationalStatus(
        adminClient,
        tenant.external_runtime_org_id,
        "suspended"
      );
    }

    await logPlatformAuditEvent({
      actorAdminId: admin.id,
      action: "tenant.archive",
      resourceType: "platform_tenants",
      resourceId: tenantId,
      tenantId,
      metadata: { slug: tenant.slug, name: tenant.name },
    });

    revalidatePath("/");
    revalidatePath("/clientes");
    revalidatePath("/organizacoes");
    return { success: true as const, mode: "archive" as const };
  }

  // Exclusão definitiva exige confirmação exata do slug
  if ((confirmSlug || "").trim().toLowerCase() !== String(tenant.slug).toLowerCase()) {
    return {
      success: false as const,
      error: `Para excluir definitivamente, confirme digitando o slug exato "${tenant.slug}".`,
    };
  }

  // Verifica referências históricas de auditoria/suporte com ON DELETE RESTRICT
  const jitCheck = await cpQuery<any[]>(adminClient, "support_access_requests", (t) =>
    t.select("id").eq("tenant_id", tenantId).limit(1)
  );
  if ((jitCheck.data ?? []).length > 0) {
    return {
      success: false as const,
      error:
        "Este inquilino possui sessões auditadas de suporte JIT (ON DELETE RESTRICT). Utilize 'Arquivar Cliente' para preservar a trilha legal.",
    };
  }

  if (tenant.external_runtime_org_id) {
    const cascadeRes = await deleteOperationalOrganizationCascade(
      adminClient,
      tenant.external_runtime_org_id
    );
    if (!cascadeRes.ok) {
      return {
        success: false as const,
        error: cascadeRes.error || "Não foi possível excluir a organização operacional vinculada.",
      };
    }
  }

  // Remove dependências filhas de Control Plane somente após confirmar exclusão operacional
  await Promise.all([
    cpQuery(adminClient, "platform_tenant_contacts", (t) => t.delete().eq("tenant_id", tenantId)),
    cpQuery(adminClient, "tenant_domains", (t) => t.delete().eq("tenant_id", tenantId)),
    cpQuery(adminClient, "tenant_subscriptions", (t) => t.delete().eq("tenant_id", tenantId)),
    cpQuery(adminClient, "tenant_module_entitlements", (t) => t.delete().eq("tenant_id", tenantId)),
    cpQuery(adminClient, "platform_environments", (t) => t.delete().eq("tenant_id", tenantId)),
    cpQuery(adminClient, "tenant_provisioning_jobs", (t) => t.delete().eq("tenant_id", tenantId)),
  ]);

  const delRes = await cpQuery(adminClient, "platform_tenants", (t) =>
    t.delete().eq("id", tenantId)
  );

  if (delRes.error) {
    return { success: false as const, error: delRes.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.hard_delete",
    resourceType: "platform_tenants",
    resourceId: tenantId,
    metadata: { deleted_slug: tenant.slug, deleted_name: tenant.name },
  });

  revalidatePath("/");
  revalidatePath("/clientes");
  revalidatePath("/organizacoes");
  return { success: true as const, mode: "hard_delete" as const };
}

export async function upsertTenantContactAction(input: {
  id?: string;
  tenantId: string;
  contactType: "technical" | "administrative" | "billing" | "legal";
  name: string;
  email?: string;
  phone?: string;
  isPrimary?: boolean;
}) {
  if (!UUID_REGEX.test(input.tenantId)) {
    return { success: false as const, error: "Tenant inválido." };
  }
  const cleanName = input.name.trim();
  if (cleanName.length < 2) {
    return { success: false as const, error: "Informe o nome completo do contato." };
  }
  const cleanEmail = input.email?.trim() || null;
  if (cleanEmail && !EMAIL_REGEX.test(cleanEmail)) {
    return { success: false as const, error: "E-mail do contato inválido." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const payload = {
    tenant_id: input.tenantId,
    contact_type: input.contactType,
    name: cleanName,
    email: cleanEmail,
    phone: input.phone?.trim() || null,
    is_primary: Boolean(input.isPrimary),
  };

  const res = input.id && UUID_REGEX.test(input.id)
    ? await cpQuery<any>(adminClient, "platform_tenant_contacts", (t) =>
        t.update(payload).eq("id", input.id).eq("tenant_id", input.tenantId).select("*").single()
      )
    : await cpQuery<any>(adminClient, "platform_tenant_contacts", (t) =>
        t.insert(payload).select("*").single()
      );

  if (res.error) {
    return { success: false as const, error: res.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: input.id ? "tenant.contact.update" : "tenant.contact.create",
    resourceType: "platform_tenant_contacts",
    resourceId: res.data?.id,
    tenantId: input.tenantId,
    metadata: { contact_type: input.contactType, email: cleanEmail },
  });

  revalidatePath("/clientes");
  return { success: true as const, data: res.data };
}

export async function deleteTenantContactAction(tenantId: string, contactId: string) {
  if (!UUID_REGEX.test(tenantId) || !UUID_REGEX.test(contactId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const res = await cpQuery(adminClient, "platform_tenant_contacts", (t) =>
    t.delete().eq("id", contactId).eq("tenant_id", tenantId)
  );

  if (res.error) {
    return { success: false as const, error: res.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.contact.delete",
    resourceType: "platform_tenant_contacts",
    resourceId: contactId,
    tenantId,
  });

  revalidatePath("/clientes");
  return { success: true as const };
}

export async function addTenantDomainAction(input: {
  tenantId: string;
  hostname: string;
  isPrimary?: boolean;
}) {
  if (!UUID_REGEX.test(input.tenantId)) {
    return { success: false as const, error: "Tenant inválido." };
  }
  const hostname = input.hostname.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(hostname)) {
    return { success: false as const, error: "Informe um domínio válido (ex: gabinete.seudominio.leg.br)." };
  }

  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const res = await cpQuery<any>(adminClient, "tenant_domains", (t) =>
    t
      .insert({
        tenant_id: input.tenantId,
        hostname,
        verification_status: "pending",
        is_primary: Boolean(input.isPrimary),
        certificate_status: "pending",
      })
      .select("*")
      .single()
  );

  if (res.error) {
    return { success: false as const, error: res.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.domain.add",
    resourceType: "tenant_domains",
    resourceId: res.data?.id,
    tenantId: input.tenantId,
    metadata: { hostname },
  });

  revalidatePath("/clientes");
  return { success: true as const, data: res.data };
}

export async function verifyTenantDomainAction(tenantId: string, domainId: string) {
  if (!UUID_REGEX.test(tenantId) || !UUID_REGEX.test(domainId)) {
    return { success: false as const, error: "Domínio inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const domainRowRes = await cpQuery<any>(adminClient, "tenant_domains", (t) =>
    t.select("*").eq("id", domainId).eq("tenant_id", tenantId).maybeSingle()
  );
  if (domainRowRes.error || !domainRowRes.data) {
    return { success: false as const, error: "Domínio não localizado." };
  }

  const hostname = String(domainRowRes.data.hostname || "").toLowerCase().trim();
  const isManagedPlatformHost =
    hostname.endsWith(".gabinete360.br") ||
    hostname.endsWith(".gabinete360.com.br") ||
    hostname.endsWith(".localhost");

  let dnsVerified = isManagedPlatformHost;
  let verificationMethod = isManagedPlatformHost ? "managed_subdomain" : "pending_dns";

  if (!isManagedPlatformHost) {
    try {
      const cnameRecords = await dns.resolveCname(hostname).catch(() => []);
      if (cnameRecords.some((c) => c.toLowerCase().includes("gabinete360"))) {
        dnsVerified = true;
        verificationMethod = "cname";
      } else {
        const txtRecords = await dns.resolveTxt(`_gabinete360.${hostname}`).catch(() => []);
        const expectedToken = String(domainRowRes.data.verification_token || "").trim();
        if (
          txtRecords.flat().some((entry) =>
            expectedToken ? entry.includes(expectedToken) : entry.includes("gabinete360")
          )
        ) {
          dnsVerified = true;
          verificationMethod = "txt";
        }
      }
    } catch {
      dnsVerified = false;
    }
  }

  const nowIso = new Date().toISOString();
  if (!dnsVerified) {
    await cpQuery(adminClient, "tenant_domains", (t) =>
      t
        .update({
          verification_status: "failed",
          certificate_status: "pending",
        })
        .eq("id", domainId)
        .eq("tenant_id", tenantId)
    );
    return {
      success: false as const,
      error: `DNS ainda não aponta para o Gabinete 360°. Configure CNAME para cname.gabinete360.br ou registro TXT em _gabinete360.${hostname}.`,
    };
  }

  const res = await cpQuery<any>(adminClient, "tenant_domains", (t) =>
    t
      .update({
        verification_status: "verified",
        certificate_status: "issued",
        verified_at: nowIso,
      })
      .eq("id", domainId)
      .eq("tenant_id", tenantId)
      .select("*")
      .single()
  );

  if (res.error) {
    return { success: false as const, error: res.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.domain.verify",
    resourceType: "tenant_domains",
    resourceId: domainId,
    tenantId,
    metadata: { hostname: res.data?.hostname, method: verificationMethod },
  });

  revalidatePath("/clientes");
  return { success: true as const, data: res.data };
}

export async function deleteTenantDomainAction(tenantId: string, domainId: string) {
  if (!UUID_REGEX.test(tenantId) || !UUID_REGEX.test(domainId)) {
    return { success: false as const, error: "Identificador inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const res = await cpQuery(adminClient, "tenant_domains", (t) =>
    t.delete().eq("id", domainId).eq("tenant_id", tenantId)
  );

  if (res.error) {
    return { success: false as const, error: res.error.message };
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.domain.delete",
    resourceType: "tenant_domains",
    resourceId: domainId,
    tenantId,
  });

  revalidatePath("/clientes");
  return { success: true as const };
}

export async function resendTenantOwnerInviteAction(tenantId: string, email: string) {
  if (!UUID_REGEX.test(tenantId) || !EMAIL_REGEX.test(email.trim())) {
    return { success: false as const, error: "Tenant ou e-mail inválido." };
  }
  const auth = await requireVerifiedMasterContext(MASTER_PERMISSIONS.TENANTS_MANAGE);
  if (!auth.ok) return { success: false as const, error: auth.error };

  const { adminClient, admin } = auth.ctx;
  const cleanEmail = email.trim().toLowerCase();

  const inviteRes = await adminClient.auth.admin.inviteUserByEmail(cleanEmail, {
    data: { tenant_id: tenantId, invited_via: "master_control_plane" },
  });

  if (inviteRes.error && !inviteRes.error.message?.toLowerCase().includes("already")) {
    return { success: false as const, error: inviteRes.error.message };
  }

  // Fallback de recuperação de senha caso usuário já exista no Auth
  if (inviteRes.error) {
    const recovery = await adminClient.auth.resetPasswordForEmail(cleanEmail);
    if (recovery.error) {
      return { success: false as const, error: recovery.error.message };
    }
  }

  await logPlatformAuditEvent({
    actorAdminId: admin.id,
    action: "tenant.owner_invite.resend",
    resourceType: "platform_tenants",
    resourceId: tenantId,
    tenantId,
    metadata: { email: cleanEmail },
  });

  revalidatePath("/clientes");
  return {
    success: true as const,
    message: inviteRes.error
      ? `Usuário já existente: e-mail de redefinição de acesso enviado para ${cleanEmail}.`
      : `Convite enviado com sucesso para ${cleanEmail}.`,
  };
}
