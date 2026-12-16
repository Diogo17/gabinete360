import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { randomInt } from "crypto";
import { z } from "zod";
import { createClient } from "../../../../lib/supabase/server";
import { checkRateLimitAsync, getClientIp } from "@/lib/rate-limit";
import {
  buildPortalReceiptEmail,
  sendTransactionalEmail,
} from "@/lib/notifications/email";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const clientIp = getClientIp(req.headers);
    const limitResult = await checkRateLimitAsync(`intake-lookup:${clientIp}`, {
      windowMs: 5 * 60 * 1000,
      maxRequests: 30,
    });
    if (!limitResult.allowed) {
      return NextResponse.json(
        { error: "Muitas consultas em sequência. Aguarde alguns instantes." },
        { status: 429 }
      );
    }

    const organizationId = req.nextUrl.searchParams.get("organization_id") || "";
    const rawProtocol = (req.nextUrl.searchParams.get("protocol") || "").trim().toUpperCase();
    if (!UUID_REGEX.test(organizationId) || rawProtocol.length < 4 || rawProtocol.length > 32) {
      return NextResponse.json(
        { error: "Informe o código de protocolo válido (ex.: #AT-123456)." },
        { status: 400 }
      );
    }

    const normalizedProtocol = rawProtocol.startsWith("#") ? rawProtocol : `#${rawProtocol}`;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      return NextResponse.json({ error: "Consulta pública indisponível." }, { status: 503 });
    }

    const adminDb = createAdminClient(url, serviceKey);
    const { data: demand } = await adminDb
      .from("demands")
      .select("protocol, status, created_at, updated_at")
      .eq("organization_id", organizationId)
      .in("protocol", [normalizedProtocol, rawProtocol])
      .limit(1)
      .maybeSingle();

    if (!demand) {
      return NextResponse.json({ found: false }, { status: 404 });
    }

    return NextResponse.json({
      found: true,
      protocol: demand.protocol,
      status: demand.status,
      createdAt: demand.created_at,
      updatedAt: demand.updated_at,
    });
  } catch {
    return NextResponse.json({ error: "Erro ao consultar protocolo." }, { status: 500 });
  }
}

const PublicIntakeSchema = z.object({
  organization_id: z.string().uuid("organization_id inválido."),
  citizen_name: z.string().trim().min(2, "Nome é obrigatório.").max(120),
  citizen_phone: z.string().trim().max(30).optional(),
  citizen_email: z.string().trim().email("E-mail inválido.").max(180).optional().or(z.literal("")),
  neighborhood: z.string().trim().max(120).optional(),
  category: z.string().trim().max(60).optional(),
  title: z.string().trim().min(3, "Assunto é obrigatório.").max(200),
  description: z.string().trim().min(5, "Descrição é obrigatória.").max(4000),
});

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req.headers);
    const limitResult = await checkRateLimitAsync(clientIp, { windowMs: 10 * 60 * 1000, maxRequests: 15 });

    if (!limitResult.allowed) {
      return NextResponse.json(
        { error: "Muitas solicitações enviadas em sequência. Aguarde alguns minutos." },
        { status: 429 }
      );
    }

    const body = await req.json();
    const parsed = PublicIntakeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      organization_id,
      citizen_name,
      citizen_phone,
      citizen_email,
      neighborhood,
      category,
      title,
      description,
    } = parsed.data;

    const cleanCitizenEmail = citizen_email?.trim() || "";

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const isAdmin = Boolean(url && serviceKey);
    const supabase = isAdmin
      ? createAdminClient(url!, serviceKey!)
      : await createClient();

    // 1. Confirma que organização + Control Plane + portal público estão ativos
    if (isAdmin) {
      const { data: orgStatusRow } = await supabase
        .from("organizations")
        .select("id, status, platform_tenant_id")
        .eq("id", organization_id)
        .maybeSingle();

      if (!orgStatusRow || orgStatusRow.status !== "active") {
        return NextResponse.json(
          { error: "Este gabinete ou Câmara encontra-se temporariamente suspenso ou inativo." },
          { status: 403 }
        );
      }

      if (orgStatusRow.platform_tenant_id) {
        const { data: tenantStatusRow } = await supabase
          .schema("control_plane")
          .from("platform_tenants")
          .select("status")
          .eq("id", orgStatusRow.platform_tenant_id)
          .maybeSingle();
        if (tenantStatusRow && tenantStatusRow.status !== "active") {
          return NextResponse.json(
            { error: "Contrato institucional suspenso no Painel Master." },
            { status: 403 }
          );
        }
      }
    }

    const { data: portalProfile } = await supabase
      .from("parliamentary_profiles")
      .select(
        "organization_id, default_workspace_id, portal_enabled, status, legislator_name, full_name, official_email, portal_slug"
      )
      .eq("organization_id", organization_id)
      .eq("portal_enabled", true)
      .eq("status", "active")
      .maybeSingle();

    let workspaceId = portalProfile?.default_workspace_id || null;

    if (!workspaceId && isAdmin) {
      const { data: org } = await supabase
        .from("organizations")
        .select("id, status")
        .eq("id", organization_id)
        .eq("status", "active")
        .maybeSingle();

      if (!org) {
        return NextResponse.json(
          { error: "Organização não encontrada ou inativa." },
          { status: 404 }
        );
      }

      const { data: workspace } = await supabase
        .from("workspaces")
        .select("id")
        .eq("organization_id", organization_id)
        .eq("status", "active")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      workspaceId = workspace?.id || null;
    }

    if (!portalProfile && !isAdmin) {
      return NextResponse.json(
        { error: "Portal público não habilitado para este gabinete." },
        { status: 403 }
      );
    }

    if (!workspaceId) {
      return NextResponse.json(
        { error: "Workspace operacional do gabinete não localizado." },
        { status: 400 }
      );
    }

    const protocol = `#AT-${randomInt(100000, 999999)}`;
    const locationText = neighborhood || "Não informado";

    // 2. Quando houver service_role, também registra/reutiliza o cidadão, resolve categoria e cria evento na trilha
    let citizenId: string | null = null;
    let categoryId: string | null = null;
    if (isAdmin) {
      if (citizen_phone) {
        const { data: existingCitizen } = await supabase
          .from("citizens")
          .select("id")
          .eq("organization_id", organization_id)
          .eq("phone", citizen_phone)
          .limit(1)
          .maybeSingle();
        citizenId = existingCitizen?.id || null;
      }

      if (!citizenId) {
        const { data: citizen } = await supabase
          .from("citizens")
          .insert({
            organization_id,
            name: citizen_name,
            email: cleanCitizenEmail || null,
            phone: citizen_phone || null,
            neighborhood: neighborhood || null,
            preferred_channel: cleanCitizenEmail
              ? "email"
              : citizen_phone
              ? "phone"
              : "in_person",
          })
          .select("id")
          .maybeSingle();
        citizenId = citizen?.id || null;
      }

      if (category) {
        const { data: cat } = await supabase
          .from("demand_categories")
          .select("id")
          .eq("organization_id", organization_id)
          .eq("category_key", category)
          .maybeSingle();
        categoryId = cat?.id || null;
      }
    }

    const insertPayload = {
      organization_id,
      workspace_id: workspaceId,
      created_by: null,
      ...(citizenId ? { citizen_id: citizenId } : {}),
      ...(categoryId ? { category_id: categoryId } : {}),
      title,
      description,
      location_text: locationText,
      priority: "medium",
      status: "received",
      classification: "public",
      protocol,
      requester_name: citizen_name,
      requester_phone: citizen_phone || null,
      source_channel: "portal",
    };

    const { data: insertedDemand, error } = isAdmin
      ? await supabase.from("demands").insert(insertPayload).select("id").maybeSingle()
      : await supabase.from("demands").insert(insertPayload);

    if (error) {
      return NextResponse.json(
        { error: error.message || "Não foi possível registrar a solicitação." },
        { status: 500 }
      );
    }

    if (isAdmin && insertedDemand?.id) {
      await supabase.from("demand_events").insert({
        organization_id,
        demand_id: insertedDemand.id,
        event_type: "created",
        to_status: "received",
        actor_user_id: null,
        note: `Solicitação pública recebida pelo Portal (categoria: ${category ?? "geral"})`,
      });
    }

    let emailReceiptSent = false;
    if (cleanCitizenEmail) {
      const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
      const portalUrl =
        baseUrl && portalProfile?.portal_slug
          ? `${baseUrl}/portal/${portalProfile.portal_slug}`
          : undefined;
      const receipt = buildPortalReceiptEmail({
        citizenName: citizen_name,
        protocol,
        title,
        legislatorName: portalProfile?.full_name || portalProfile?.legislator_name || undefined,
        portalUrl,
      });
      const emailResult = await sendTransactionalEmail({
        to: cleanCitizenEmail,
        subject: receipt.subject,
        html: receipt.html,
        text: receipt.text,
        replyTo: portalProfile?.official_email || undefined,
      });
      emailReceiptSent = emailResult.sent;
    }

    return NextResponse.json({
      success: true,
      protocol,
      emailReceiptSent,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao registrar solicitação pública." },
      { status: 500 }
    );
  }
}
