import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { sortCouncilorsForSeats } from "@/lib/legislative/plenary-rules";
import { normalizePanelConfig } from "@/lib/legislative/plenary-led-utils";
import type {
  ChamberCouncilor,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryMesaCandidate,
  PlenarySecretReceipt,
  PlenarySession,
  PlenarySpeaker,
  PlenaryVote,
} from "@gabinete360/types";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

export async function GET(req: NextRequest) {
  try {
    const slug = (req.nextUrl.searchParams.get("slug") || "").trim().toLowerCase();
    const sessionIdParam = (req.nextUrl.searchParams.get("sessionId") || "").trim();
    const tokenParam = (req.nextUrl.searchParams.get("token") || "").trim();

    if (!slug) {
      return NextResponse.json({ error: "Identificador da Câmara (slug) obrigatório." }, { status: 400 });
    }

    const admin = getAdminSupabase();
    if (!admin) {
      return NextResponse.json({ error: "Configuração do servidor indisponível." }, { status: 500 });
    }

    const { data: chamberOrg } = await admin
      .from("organizations")
      .select("id, name, slug, kind, status, platform_tenant_id")
      .eq("slug", slug)
      .maybeSingle();

    if (!chamberOrg || chamberOrg.status !== "active") {
      return NextResponse.json({ error: "Câmara Municipal não encontrada ou temporariamente suspensa." }, { status: 404 });
    }

    if (chamberOrg.platform_tenant_id) {
      const { data: cpTenant } = await admin
        .schema("control_plane")
        .from("platform_tenants")
        .select("status")
        .eq("id", chamberOrg.platform_tenant_id)
        .maybeSingle();
      if (cpTenant && cpTenant.status !== "active") {
        return NextResponse.json({ error: "Câmara Municipal com contrato suspenso." }, { status: 403 });
      }
    }

    let sessionRow: PlenarySession | null = null;
    if (sessionIdParam) {
      const { data } = await admin
        .from("plenary_sessions")
        .select("*")
        .eq("id", sessionIdParam)
        .eq("chamber_organization_id", chamberOrg.id)
        .is("deleted_at", null)
        .maybeSingle();
      sessionRow = (data ?? null) as PlenarySession | null;
    } else {
      const { data: liveSessions } = await admin
        .from("plenary_sessions")
        .select("*")
        .eq("chamber_organization_id", chamberOrg.id)
        .is("deleted_at", null)
        .in("status", ["in_voting", "open", "suspended"])
        .order("opened_at", { ascending: false, nullsFirst: false })
        .limit(10);

      if (liveSessions && liveSessions.length > 0) {
        const priority: Record<string, number> = { in_voting: 0, open: 1, suspended: 2 };
        const sortedLive = [...(liveSessions as PlenarySession[])].sort((a, b) => {
          const pa = priority[a.status] ?? 9;
          const pb = priority[b.status] ?? 9;
          if (pa !== pb) return pa - pb;
          const ta = new Date(a.opened_at || a.updated_at || a.scheduled_for).getTime();
          const tb = new Date(b.opened_at || b.updated_at || b.scheduled_for).getTime();
          return tb - ta;
        });
        sessionRow = sortedLive[0] ?? null;
      } else {
        const { data: latestSessions } = await admin
          .from("plenary_sessions")
          .select("*")
          .eq("chamber_organization_id", chamberOrg.id)
          .is("deleted_at", null)
          .neq("status", "cancelled")
          .order("scheduled_for", { ascending: false })
          .limit(1);
        sessionRow = (latestSessions?.[0] ?? null) as PlenarySession | null;
      }
    }

    if (!sessionRow) {
      return NextResponse.json(
        {
          success: true,
          noSessionYet: true,
          serverNowIso: new Date().toISOString(),
          chamber: { id: chamberOrg.id, name: chamberOrg.name, slug: chamberOrg.slug },
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // Autenticação do Telão: OU membro autenticado OU token de pareamento / PIN da sessão
    let authorized = false;
    let isController = false;
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const [{ data: canAccess }, { data: canControl }] = await Promise.all([
          supabase.rpc("can_access_chamber_plenary", {
            p_chamber_org_id: chamberOrg.id,
            p_user_id: user.id,
          }),
          supabase.rpc("can_control_chamber_plenary", {
            p_chamber_org_id: chamberOrg.id,
            p_user_id: user.id,
          }),
        ]);
        authorized = Boolean(canAccess);
        isController = Boolean(canControl);
      }
    } catch {
      authorized = false;
    }

    if (
      !authorized &&
      tokenParam &&
      (tokenParam === sessionRow.display_access_token || tokenParam === sessionRow.attendance_pin)
    ) {
      authorized = true;
    }

    if (!authorized) {
      return NextResponse.json(
        {
          success: false,
          requiresToken: true,
          chamber: { id: chamberOrg.id, name: chamberOrg.name, slug: chamberOrg.slug },
          sessionSummary: {
            id: sessionRow.id,
            title: sessionRow.title,
            session_type: sessionRow.session_type,
            status: sessionRow.status,
          },
          error: "Informe o código/PIN de pareamento da sessão para conectar este Telão.",
        },
        { status: 401 }
      );
    }

    // Blindagem total quando Sessão Secreta está ativa em tela pública (RI Arts. 26-27)
    // Aplica-se sempre em /painel/* (inclusive se alguém logado abrir no computador do telão).
    if (sessionRow.is_secret_session) {
      return NextResponse.json(
        {
          success: true,
          secretSessionLock: true,
          serverNowIso: new Date().toISOString(),
          chamber: { id: chamberOrg.id, name: chamberOrg.name, slug: chamberOrg.slug },
          governanceConfig: null,
          session: {
            id: sessionRow.id,
            title: sessionRow.title,
            session_type: sessionRow.session_type,
            status: sessionRow.status,
            current_phase: sessionRow.current_phase,
            display_mode: "secreta",
            is_secret_session: true,
            scheduled_for: sessionRow.scheduled_for,
          },
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    const [legRes, govCfgRes, councilorsRes, attRes, agendaRes, speakersRes, normRes] = await Promise.all([
      admin.from("chamber_legislatures").select("id, name, total_seats").eq("id", sessionRow.legislature_id).maybeSingle(),
      admin.from("chamber_governance_configs").select("lom_citation_label, ri_citation_label, mesa_roles_config").eq("organization_id", chamberOrg.id).maybeSingle(),
      admin.from("chamber_councilors").select("id, seat_number, full_name, parliamentary_name, party, birth_date, avatar_url, mandate_status, is_voting_active").eq("chamber_organization_id", chamberOrg.id).is("deleted_at", null),
      admin.from("plenary_attendance").select("councilor_id, status, arrival_phase, checked_in_at").eq("session_id", sessionRow.id),
      admin.from("plenary_agenda_items").select("*").eq("session_id", sessionRow.id).is("deleted_at", null).order("order_index", { ascending: true }),
      admin.from("plenary_speakers").select("*").eq("session_id", sessionRow.id).is("deleted_at", null).order("order_index", { ascending: true }),
      sessionRow.projected_norm_node_id
        ? admin.from("norm_nodes").select("id, norm_document_id, code_label, heading, path_breadcrumb, status, consolidated_markup, clean_text, last_change_norm, last_change_date").eq("id", sessionRow.projected_norm_node_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const agendaItems = (agendaRes.data ?? []) as PlenaryAgendaItem[];
    const activeItem = sessionRow.active_agenda_item_id
      ? agendaItems.find((a) => a.id === sessionRow.active_agenda_item_id) ?? null
      : null;

    let openVotes: PlenaryVote[] = [];
    let secretReceipts: PlenarySecretReceipt[] = [];
    let mesaCandidates: PlenaryMesaCandidate[] = [];

    if (activeItem) {
      if (activeItem.voting_mode === "secreta") {
        const [{ data: recs }, { data: cands }] = await Promise.all([
          admin.from("plenary_secret_receipts").select("id, agenda_item_id, councilor_id, receipt_hash, cast_at").eq("agenda_item_id", activeItem.id),
          activeItem.item_kind === "eleicao_cargo"
            ? admin.from("plenary_mesa_candidates").select("*").eq("agenda_item_id", activeItem.id)
            : Promise.resolve({ data: [] }),
        ]);
        secretReceipts = (recs ?? []) as PlenarySecretReceipt[];
        // Em escrutínio secreto aberto, nunca expõe contagem parcial de votos por candidato!
        mesaCandidates = ((cands ?? []) as PlenaryMesaCandidate[]).map((c) => ({
          ...c,
          votes_received: activeItem.voting_status === "voting_open" ? 0 : c.votes_received,
          is_winner: activeItem.voting_status === "voting_open" ? false : c.is_winner,
        }));
      } else {
        const { data: votes } = await admin
          .from("plenary_votes")
          .select("id, agenda_item_id, councilor_id, choice, is_tiebreak_vote, receipt_hash, cast_at")
          .eq("agenda_item_id", activeItem.id);
        openVotes = (votes ?? []) as PlenaryVote[];
      }
    }

    // Mascarar votos parciais de item secreto se ainda estiver aberto
    const sanitizedAgenda = agendaItems.map((item) => {
      if (item.voting_mode === "secreta" && item.voting_status === "voting_open") {
        return {
          ...item,
          votes_yes: 0,
          votes_no: 0,
          votes_abstain: 0,
          votes_blocked: 0,
        };
      }
      return item;
    });

    // Não expõe PIN nem display_access_token para contas comuns fora do Telão pareado!
    const isPairedDisplayScreen = Boolean(
      tokenParam && tokenParam === sessionRow.display_access_token
    );
    const canShowLivePin = Boolean(
      sessionRow.show_presence_pin_on_display !== false &&
        !sessionRow.is_secret_session &&
        (sessionRow.status === "open" || sessionRow.status === "in_voting") &&
        (isController || isPairedDisplayScreen)
    );

    const {
      attendance_pin: livePin,
      display_access_token: _tok,
      ...safeSession
    } = sessionRow;

    return NextResponse.json(
      {
        success: true,
        serverNowIso: new Date().toISOString(),
        chamber: { id: chamberOrg.id, name: chamberOrg.name, slug: chamberOrg.slug },
        legislature: legRes.data ?? { name: "Legislatura Atual", total_seats: 15 },
        governanceConfig: govCfgRes.data ?? null,
        session: {
          ...safeSession,
          panel_layout: safeSession.panel_layout === "led_almg" ? "led_almg" : "classico",
          panel_config: normalizePanelConfig(safeSession.panel_config),
        },
        livePresencePin: canShowLivePin ? livePin : null,
        councilors: sortCouncilorsForSeats((councilorsRes.data ?? []) as ChamberCouncilor[]),
        attendance: (attRes.data ?? []) as PlenaryAttendance[],
        agendaItems: sanitizedAgenda,
        activeItem: sanitizedAgenda.find((a) => a.id === activeItem?.id) ?? null,
        openVotes,
        secretReceipts,
        mesaCandidates,
        speakers: (speakersRes.data ?? []) as PlenarySpeaker[],
        projectedNormNode: normRes.data ?? null,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao carregar painel do Plenário." },
      { status: 500 }
    );
  }
}
