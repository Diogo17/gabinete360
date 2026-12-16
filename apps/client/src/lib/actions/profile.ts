"use server";

import { revalidatePath } from "next/cache";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "../supabase/server";
import { safeHttpUrl } from "../security/sanitize";
import { isLeadershipRole } from "../rbac/roles";
import {
  parliamentaryProfileSchema,
  type ParliamentaryProfileFormData,
} from "../validation/schemas";

export interface UpdateProfileInput {
  displayName: string;
  roleTitle?: string;
  phone?: string;
  avatarUrl?: string;
}

export interface ProfileActionResult {
  success: boolean;
  error?: string | null;
  data?: any;
}

function getProfileAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

/**
 * Atualiza os dados de perfil (nome, cargo, telefone, foto) do usuário autenticado no Operational Plane.
 */
export async function updateClientUserProfile(input: UpdateProfileInput): Promise<ProfileActionResult> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }

    const { data, error } = await supabase
      .from("profiles")
      .upsert({
        user_id: user.id,
        display_name: input.displayName.trim(),
        avatar_path: safeHttpUrl(input.avatarUrl, { allowRelative: true }),
        phone: input.phone || null,
        institutional_role: input.roleTitle || null,
        updated_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/equipe");
    revalidatePath("/dashboard");
    revalidatePath("/configuracoes");
    revalidatePath("/portal");
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err.message || "Erro inesperado ao atualizar perfil." };
  }
}

/**
 * Salva o Perfil Parlamentar e configurações do Portal Público, sincronizando
 * `parliamentary_profiles`, `organizations` e `profiles` para reflexão imediata no `/portal`.
 */
export async function saveParliamentaryPortalProfile(
  rawInput: ParliamentaryProfileFormData
): Promise<ProfileActionResult> {
  try {
    const parsed = parliamentaryProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return {
        success: false,
        error: firstIssue?.message || "Dados do perfil parlamentar inválidos.",
      };
    }

    const input = parsed.data;
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return { success: false, error: "Usuário não autenticado." };
    }

    const { data: membership, error: memErr } = await supabase
      .from("memberships")
      .select("id, role, status")
      .eq("organization_id", input.organizationId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (memErr || !membership) {
      return { success: false, error: "Acesso negado a esta organização." };
    }

    let hasLeadership = isLeadershipRole(membership.role);
    if (!hasLeadership) {
      const { data: govCtx } = await supabase.rpc("get_chamber_governance_context", {
        p_org_id: input.organizationId,
      });
      hasLeadership = Boolean(govCtx?.caller_is_active_president || govCtx?.caller_can_manage_chamber);
    }

    if (!hasLeadership) {
      return {
        success: false,
        error: "Apenas a Presidência ativa, parlamentar titular ou chefia de gabinete podem editar o perfil público.",
      };
    }

    const { data: workspace } = await supabase
      .from("workspaces")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const cleanHighlights = input.highlights.map((h) => h.trim()).filter(Boolean);

    const profilePayload = {
      organization_id: input.organizationId,
      default_workspace_id: workspace?.id || null,
      portal_slug: input.portalSlug,
      cabinet_name: input.cabinetName,
      jurisdiction: input.jurisdiction,
      institution_type: input.institutionType,
      parliamentary_role: input.parliamentaryRole,
      legislator_name: input.legislatorName,
      full_name: input.fullName || null,
      party: input.party || null,
      state: input.state.toUpperCase(),
      municipality: input.municipality,
      district: input.district || null,
      legislature_number: input.legislatureNumber || null,
      office_address: input.officeAddress || null,
      official_email: input.officialEmail || null,
      official_phone: input.officialPhone || null,
      official_site: safeHttpUrl(input.officialSite),
      avatar_url: safeHttpUrl(input.avatarUrl, { allowRelative: true }),
      bio_headline: input.bioHeadline || null,
      biography: input.biography || null,
      highlights: cleanHighlights,
      chamber_name: input.chamberName,
      chamber_address: input.chamberAddress || null,
      chamber_cep: input.chamberCep || null,
      portal_enabled: input.portalEnabled,
      portal_cta_label: input.portalCtaLabel || null,
      neighborhood_placeholder: input.neighborhoodPlaceholder || null,
      status: "active",
      updated_at: nowIso,
    };

    // Verifica se já existe registro para atualizar ou inserir
    const { data: existingProfile } = await supabase
      .from("parliamentary_profiles")
      .select("id")
      .eq("organization_id", input.organizationId)
      .maybeSingle();

    const { data: savedProfile, error: saveErr } = existingProfile?.id
      ? await supabase
          .from("parliamentary_profiles")
          .update(profilePayload)
          .eq("id", existingProfile.id)
          .select("*")
          .single()
      : await supabase
          .from("parliamentary_profiles")
          .insert(profilePayload)
          .select("*")
          .single();

    if (saveErr) {
      return { success: false, error: saveErr.message };
    }

    // Sincroniza campos públicos/identitários em organizations
    const { error: orgErr } = await supabase
      .from("organizations")
      .update({
        name: `${input.cabinetName} - ${input.municipality}/${input.state.toUpperCase()}`,
        parliamentarian_name: input.legislatorName,
        municipality: input.municipality,
        state: input.state.toUpperCase(),
        avatar_url: safeHttpUrl(input.avatarUrl, { allowRelative: true }),
        description: input.bioHeadline || input.biography?.slice(0, 220) || null,
        agenda_sync_url: safeHttpUrl(input.agendaSyncUrl),
      })
      .eq("id", input.organizationId);

    if (orgErr) {
      return {
        success: false,
        error: orgErr.message || "Falha ao sincronizar organização com o portal público.",
      };
    }

    // Sincroniza perfil pessoal quando o usuário logado é o titular
    if (membership.role === "parliamentarian" || membership.role === "owner" || membership.role === "president") {
      const displayName = input.fullName
        ? `${input.fullName} (${input.legislatorName})`
        : input.legislatorName;
      const { error: profErr } = await supabase.from("profiles").upsert({
        user_id: user.id,
        display_name: displayName,
        avatar_path: safeHttpUrl(input.avatarUrl, { allowRelative: true }),
        phone: input.officialPhone || null,
        institutional_role: input.legislatureNumber
          ? `${input.parliamentaryRole === "vereador" ? "Vereador" : "Parlamentar"} (${input.legislatureNumber})`
          : "Parlamentar",
        updated_at: nowIso,
      });
      if (profErr) {
        return {
          success: false,
          error: profErr.message || "Perfil parlamentar salvo, mas houve erro ao atualizar seu perfil pessoal.",
        };
      }
    }

    // Sincronização bidirecional Client -> Master Control Plane (tenants e contato principal)
    const adminClient = getProfileAdminClient();
    if (adminClient) {
      const { data: orgLink } = await adminClient
        .from("organizations")
        .select("platform_tenant_id")
        .eq("id", input.organizationId)
        .maybeSingle();

      const platformTenantId = orgLink?.platform_tenant_id as string | null | undefined;
      if (platformTenantId) {
        await adminClient
          .schema("control_plane")
          .from("platform_tenants")
          .update({
            name: input.cabinetName,
            legal_name: `${input.cabinetName} - ${input.municipality}/${input.state.toUpperCase()}`,
            slug: input.portalSlug,
            updated_at: nowIso,
          })
          .eq("id", platformTenantId);

        if (input.officialEmail || input.officialPhone) {
          const contactName = input.fullName || input.legislatorName;
          const { data: primaryContact } = await adminClient
            .schema("control_plane")
            .from("platform_tenant_contacts")
            .select("id")
            .eq("tenant_id", platformTenantId)
            .eq("is_primary", true)
            .limit(1)
            .maybeSingle();

          if (primaryContact?.id) {
            await adminClient
              .schema("control_plane")
              .from("platform_tenant_contacts")
              .update({
                name: contactName,
                email: input.officialEmail || null,
                phone: input.officialPhone || null,
                updated_at: nowIso,
              })
              .eq("id", primaryContact.id);
          } else {
            await adminClient
              .schema("control_plane")
              .from("platform_tenant_contacts")
              .insert({
                tenant_id: platformTenantId,
                contact_type: "administrative",
                name: contactName,
                email: input.officialEmail || null,
                phone: input.officialPhone || null,
                is_primary: true,
              });
          }
        }
      }
    }

    revalidatePath("/");
    revalidatePath("/dashboard");
    revalidatePath("/configuracoes");
    revalidatePath("/portal");
    revalidatePath(`/portal/${input.portalSlug}`);
    revalidatePath("/portal/legislativo");
    revalidatePath(`/portal/${input.portalSlug}/legislativo`);

    return { success: true, data: savedProfile };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Erro inesperado ao salvar perfil parlamentar.",
    };
  }
}
