import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { withSpan } from "@/lib/telemetry";

const UuidSchema = z.string().uuid("citizenId inválido.");
const ADMIN_ROLES = new Set(["parliamentarian", "chief_of_staff", "owner", "admin"]);

const AnonymizeSchema = z.object({
  action: z.literal("anonymize"),
  citizenId: z.string().uuid("citizenId inválido."),
  organizationId: z.string().uuid("organizationId inválido.").optional(),
  reason: z.string().trim().min(5, "Informe o motivo da solicitação (mín. 5 caracteres).").max(500),
});

async function resolveMembership(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  organizationId?: string
) {
  let query = supabase
    .from("memberships")
    .select("id, organization_id, role")
    .eq("user_id", userId)
    .eq("status", "active");

  if (organizationId) {
    query = query.eq("organization_id", organizationId);
  }

  const { data } = await query.limit(1).maybeSingle();
  return data;
}

/**
 * LGPD Art. 18 (II e V) — Exportação estruturada dos dados pessoais do titular,
 * com isolamento estrito por organization_id (nunca expõe denúncias anônimas).
 */
export async function GET(req: NextRequest) {
  try {
    const citizenId = req.nextUrl.searchParams.get("citizenId") ?? "";
    const parsedId = UuidSchema.safeParse(citizenId);
    if (!parsedId.success) {
      return NextResponse.json({ error: "citizenId inválido." }, { status: 400 });
    }

    const orgParam = req.nextUrl.searchParams.get("organizationId") || undefined;
    if (orgParam && !UuidSchema.safeParse(orgParam).success) {
      return NextResponse.json({ error: "organizationId inválido." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const membership = await resolveMembership(supabase, user.id, orgParam);
    if (!membership) {
      return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
    }

    const rateLimit = await checkRateLimitAsync(`lgpd:export:${membership.organization_id}:${user.id}`, {
      windowMs: 60 * 1000,
      maxRequests: 20,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Limite de exportações LGPD atingido. Aguarde um minuto." },
        { status: 429 }
      );
    }

    return await withSpan(
      "lgpd.citizen.export",
      { "tenant.organization_id": membership.organization_id, "lgpd.citizen_id": parsedId.data },
      async () => {
        const { data: citizen, error: citizenErr } = await supabase
          .from("citizens")
          .select(
            "id, name, cpf, email, phone, birth_date, gender, neighborhood, city, state, address_line, preferred_channel, tags, status, created_at, updated_at"
          )
          .eq("id", parsedId.data)
          .eq("organization_id", membership.organization_id)
          .maybeSingle();

        if (citizenErr || !citizen) {
          return NextResponse.json({ error: "Titular não encontrado neste gabinete." }, { status: 404 });
        }

        const { data: demands } = await supabase
          .from("demands")
          .select("id, protocol, title, status, priority, location_text, created_at, updated_at")
          .eq("organization_id", membership.organization_id)
          .eq("citizen_id", citizen.id)
          .order("created_at", { ascending: false })
          .limit(100);

        return NextResponse.json({
          success: true,
          lgpdBasis: "Lei nº 13.709/2018 (Art. 18, II e V — Acesso e Portabilidade)",
          exportedAt: new Date().toISOString(),
          organizationId: membership.organization_id,
          dataSubject: citizen,
          relatedDemands: demands ?? [],
        });
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao exportar dados LGPD.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * LGPD Art. 18 (VI) — Anonimização segura dos dados pessoais do titular,
 * preservando protocolos administrativos sem exclusão destrutiva de chaves estrangeiras.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = await req.json();
    const parsed = AnonymizeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { citizenId, organizationId, reason } = parsed.data;
    const membership = await resolveMembership(supabase, user.id, organizationId);
    if (!membership) {
      return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
    }

    if (!ADMIN_ROLES.has(membership.role)) {
      return NextResponse.json(
        { error: "Apenas o parlamentar ou chefia de gabinete podem executar anonimização LGPD." },
        { status: 403 }
      );
    }

    const rateLimit = await checkRateLimitAsync(`lgpd:anonymize:${membership.organization_id}:${user.id}`, {
      windowMs: 60 * 1000,
      maxRequests: 10,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Limite de solicitações de anonimização atingido. Aguarde um minuto." },
        { status: 429 }
      );
    }

    return await withSpan(
      "lgpd.citizen.anonymize",
      { "tenant.organization_id": membership.organization_id, "lgpd.citizen_id": citizenId },
      async () => {
        const anonymizedAt = new Date().toISOString();
        const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        const db = url && serviceKey ? createAdminClient(url, serviceKey) : supabase;

        const { data: existingCitizen } = await db
          .from("citizens")
          .select("id, phone")
          .eq("id", citizenId)
          .eq("organization_id", membership.organization_id)
          .maybeSingle();

        if (!existingCitizen) {
          return NextResponse.json({ error: "Titular não encontrado neste gabinete." }, { status: 404 });
        }

        const { data: updated, error: updateErr } = await db
          .from("citizens")
          .update({
            name: "Titular Anonimizado (LGPD)",
            cpf: null,
            email: null,
            phone: null,
            birth_date: null,
            gender: null,
            address_line: null,
            tags: [],
            notes: `[Anonimizado em ${anonymizedAt} | Motivo: ${reason}]`,
            status: "inactive",
            updated_at: anonymizedAt,
          })
          .eq("id", citizenId)
          .eq("organization_id", membership.organization_id)
          .select("id, status, updated_at")
          .maybeSingle();

        if (updateErr) {
          return NextResponse.json({ error: updateErr.message }, { status: 500 });
        }

        if (!updated) {
          return NextResponse.json({ error: "Titular não encontrado neste gabinete." }, { status: 404 });
        }

        // Propaga anonimização para cópias denormalizadas de PII em demandas e contatos WhatsApp
        await db
          .from("demands")
          .update({
            requester_name: "Titular Anonimizado (LGPD)",
            requester_phone: null,
            updated_at: anonymizedAt,
          })
          .eq("organization_id", membership.organization_id)
          .eq("citizen_id", citizenId);

        const rawPhone = existingCitizen.phone ? String(existingCitizen.phone) : "";
        const phoneDigits = rawPhone.replace(/\D/g, "");
        if (rawPhone) {
          await db
            .from("whatsapp_contacts")
            .update({ name: "Titular Anonimizado (LGPD)", updated_at: anonymizedAt })
            .eq("gabinete_id", membership.organization_id)
            .eq("phone", rawPhone);
        }
        if (phoneDigits && phoneDigits !== rawPhone) {
          await db
            .from("whatsapp_contacts")
            .update({ name: "Titular Anonimizado (LGPD)", updated_at: anonymizedAt })
            .eq("gabinete_id", membership.organization_id)
            .eq("phone", phoneDigits);
        }

        return NextResponse.json({
          success: true,
          lgpdBasis: "Lei nº 13.709/2018 (Art. 18, VI — Anonimização)",
          citizenId: updated.id,
          status: updated.status,
          anonymizedAt,
        });
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao processar anonimização LGPD.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
