"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { createClient } from "../../../lib/supabase/client";
import {
  createPlenarySessionAction,
  deleteOrCancelPlenarySessionAction,
  editPlenarySessionAction,
  listPlenarySessionsAction,
} from "../../../lib/actions/plenary";
import { restoreLegislativeEntityAction } from "../../../lib/actions/legislative-history";
import {
  PLENARY_SESSION_TYPE_LABELS,
  buildLegislatureTermPeriods,
  getQuorumThresholds,
  resolveChamberMesaRoles,
  validateExtraordinaryConvocation,
} from "../../../lib/legislative/plenary-rules";
import type {
  ChamberCouncilor,
  ChamberCouncilorPresence,
  ChamberGovernanceContext,
  PlenaryDisplayPreset,
  PlenarySession,
  PlenarySessionType,
} from "@gabinete360/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  NoticeBanner,
  Select,
  SkeletonLoader,
  Textarea,
} from "@gabinete360/ui";
import {
  ArrowLeft,
  CalendarClock,
  Crown,
  Edit3,
  ExternalLink,
  FileText,
  Gavel,
  History,
  KeyRound,
  Lock,
  Monitor,
  Plus,
  RotateCcw,
  Trash2,
  Tv2,
  Users,
  Vote,
  XCircle,
} from "lucide-react";

const STATUS_BADGE: Record<string, { label: string; variant: "neutral" | "green" | "amber" | "red" }> = {
  scheduled: { label: "Agendada", variant: "neutral" },
  open: { label: "Em Andamento", variant: "green" },
  in_voting: { label: "Em Votação", variant: "amber" },
  suspended: { label: "Suspensa", variant: "amber" },
  closed: { label: "Encerrada", variant: "neutral" },
  cancelled: { label: "Cancelada", variant: "red" },
};

export default function PlenarioHubPage() {
  const { organization } = useOrganization();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [context, setContext] = useState<ChamberGovernanceContext | null>(null);
  const [chamberSlug, setChamberSlug] = useState("");
  const effectiveChamberSlug = chamberSlug || (organization?.kind === "chamber" ? organization.slug : "") || "";
  const [sessions, setSessions] = useState<PlenarySession[]>([]);
  const [archivedSessions, setArchivedSessions] = useState<PlenarySession[]>([]);
  const [councilors, setCouncilors] = useState<ChamberCouncilor[]>([]);
  const [displayPresets, setDisplayPresets] = useState<PlenaryDisplayPreset[]>([]);
  const [onlinePresences, setOnlinePresences] = useState<ChamberCouncilorPresence[]>([]);
  const [realtimeOnlineIds, setRealtimeOnlineIds] = useState<Set<string>>(() => new Set());
  const [presenceTick, setPresenceTick] = useState(0);
  const [availableItems, setAvailableItems] = useState<
    Array<{ id: string; number: string; year: number; title: string; type: string; status: string }>
  >([]);
  const [viewTab, setViewTab] = useState<"active" | "trash">("active");

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editingSession, setEditingSession] = useState<PlenarySession | null>(null);
  const [editForm, setEditForm] = useState({
    sessionType: "ordinaria" as PlenarySessionType,
    sessionNumber: "1",
    sessionYear: String(new Date().getFullYear()),
    title: "",
    scheduledFor: "",
    convocationNoticeDate: "",
    convocationSource: "presidente" as "regimental" | "prefeito" | "presidente" | "terco_vereadores",
    convocationMeetingLimit: "6",
    notes: "",
  });

  const [deleteTarget, setDeleteTarget] = useState<PlenarySession | null>(null);
  const [deleteMode, setDeleteMode] = useState<"cancel" | "soft_delete">("cancel");
  const [deleteReason, setDeleteReason] = useState("");

  const todayIso = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    sessionType: "ordinaria" as PlenarySessionType,
    sessionNumber: "1",
    sessionYear: String(new Date().getFullYear()),
    title: "",
    scheduledFor: `${todayIso}T20:30`,
    convocationNoticeDate: todayIso,
    convocationSource: "presidente" as "regimental" | "prefeito" | "presidente" | "terco_vereadores",
    convocationMeetingLimit: "6",
    includeVice2: true,
    targetBiennium: "2027-2028",
    presetId: "",
    initialAgendaItemIds: [] as string[],
    notes: "",
  });

  const loadData = useCallback(async () => {
    if (!organization?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await listPlenarySessionsAction(organization.id);
      if (!res.success) {
        setError(res.error || "Não foi possível carregar o Plenário Digital.");
        return;
      }
      setContext(res.context ?? null);
      if (res.chamberSlug) setChamberSlug(res.chamberSlug);
      if (res.context?.governance_config) {
        const hasVice2 = resolveChamberMesaRoles(res.context.governance_config).some(
          (r) => r.key === "vice_presidente_2"
        );
        const periods = buildLegislatureTermPeriods(
          res.context.legislature?.starts_on,
          res.context.legislature?.ends_on,
          res.context.governance_config.mesa_term_years
        );
        setForm((prev) => ({
          ...prev,
          includeVice2: hasVice2,
          targetBiennium: periods[periods.length - 1] || prev.targetBiennium,
        }));
      }
      setSessions(res.sessions ?? []);
      setArchivedSessions(res.archivedSessions ?? []);
      setCouncilors(res.councilors ?? []);
      setDisplayPresets(res.displayPresets ?? []);
      setOnlinePresences(res.onlinePresences ?? []);
      setAvailableItems(res.legislativeItems ?? []);
    } finally {
      setLoading(false);
    }
  }, [organization?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const chamberId = context?.chamber?.id;
    if (!chamberId) return;
    const supabase = createClient();
    const syncPresence = (ch: ReturnType<typeof supabase.channel>) => {
      const state = ch.presenceState() as Record<string, Array<{ councilor_ids?: string[] }>>;
      const ids = new Set<string>();
      for (const entries of Object.values(state)) {
        for (const entry of entries) {
          if (Array.isArray(entry.councilor_ids)) {
            for (const cid of entry.councilor_ids) ids.add(cid);
          }
        }
      }
      setRealtimeOnlineIds(ids);
    };
    const ch = supabase.channel(`chamber-online:${chamberId}`);
    if (ch.state === "joined" || ch.state === "joining") {
      syncPresence(ch);
    } else {
      ch.on("presence", { event: "sync" }, () => syncPresence(ch))
        .on("presence", { event: "join" }, () => syncPresence(ch))
        .on("presence", { event: "leave" }, () => syncPresence(ch))
        .subscribe();
    }

    const dbCh = supabase
      .channel(`chamber-presence-db:${chamberId}:plenario`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "chamber_councilor_presence",
          filter: `chamber_organization_id=eq.${chamberId}`,
        },
        (payload) => {
          const row = (payload.new || payload.old) as ChamberCouncilorPresence | undefined;
          if (!row?.councilor_id) return;
          setOnlinePresences((prev) => {
            if (payload.eventType === "DELETE") {
              return prev.filter((p) => p.councilor_id !== row.councilor_id);
            }
            const rest = prev.filter((p) => p.councilor_id !== row.councilor_id);
            return [...rest, payload.new as ChamberCouncilorPresence];
          });
        }
      )
      .subscribe();
    const timer = setInterval(() => {
      syncPresence(ch);
      setPresenceTick((t) => t + 1);
    }, 5000);
    return () => {
      clearInterval(timer);
      void supabase.removeChannel(dbCh);
    };
  }, [context?.chamber?.id]);

  const onlineCouncilorsCount = useMemo(() => {
    void presenceTick;
    const now = Date.now();
    const set = new Set<string>(realtimeOnlineIds);
    for (const p of onlinePresences) {
      if (now - new Date(p.last_seen_at).getTime() <= 120_000) {
        set.add(p.councilor_id);
      }
    }
    return councilors.filter((c) => set.has(c.id)).length;
  }, [councilors, onlinePresences, realtimeOnlineIds, presenceTick]);

  const extraordinaryWarning = useMemo(() => {
    if (form.sessionType !== "extraordinaria") return null;
    return validateExtraordinaryConvocation(form.convocationNoticeDate, form.scheduledFor).warning;
  }, [form.sessionType, form.convocationNoticeDate, form.scheduledFor]);

  const handleOpenCreate = (presetType?: PlenarySessionType) => {
    const type = presetType || "ordinaria";
    const nextNum =
      sessions.filter((s) => s.session_type === type && s.session_year === new Date().getFullYear()).length + 1;
    const defaultTitle =
      type === "eleicao_mesa"
        ? `Sessão Especial de Eleição da Mesa Diretora (${form.targetBiennium})`
        : type === "preparatoria_posse"
          ? "Sessão Preparatória de Posse & Instalação da Legislatura"
          : type === "extraordinaria"
            ? `${nextNum}ª Sessão Extraordinária de ${new Date().getFullYear()}`
            : type === "solene"
              ? `${nextNum}ª Sessão Solene`
              : type === "secreta"
                ? `${nextNum}ª Sessão Secreta`
                : `${nextNum}ª Sessão Ordinária de ${new Date().getFullYear()}`;
    setForm((prev) => ({
      ...prev,
      sessionType: type,
      sessionNumber: String(nextNum),
      title: defaultTitle,
      initialAgendaItemIds: [],
      presetId: displayPresets.find((p) => p.is_default)?.id || "",
      notes: "",
    }));
    setFormError(null);
    setIsCreateOpen(true);
  };

  const handleOpenEdit = (s: PlenarySession) => {
    const dt = new Date(s.scheduled_for);
    const localIso = Number.isNaN(dt.getTime())
      ? `${todayIso}T20:30`
      : new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setEditForm({
      sessionType: s.session_type,
      sessionNumber: String(s.session_number),
      sessionYear: String(s.session_year),
      title: s.title,
      scheduledFor: localIso,
      convocationNoticeDate: s.convocation_notice_date || todayIso,
      convocationSource: s.convocation_source || "presidente",
      convocationMeetingLimit: String(s.convocation_meeting_limit || 6),
      notes: s.notes || "",
    });
    setFormError(null);
    setEditingSession(s);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSession) return;
    const parsedDate = new Date(editForm.scheduledFor);
    if (Number.isNaN(parsedDate.getTime())) {
      setFormError("Data e horário previstos inválidos.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await editPlenarySessionAction(editingSession.id, {
        sessionType: editForm.sessionType,
        sessionNumber: Number(editForm.sessionNumber) || 1,
        sessionYear: Number(editForm.sessionYear) || new Date().getFullYear(),
        title: editForm.title,
        scheduledFor: parsedDate.toISOString(),
        convocationNoticeDate:
          editForm.sessionType === "extraordinaria" ? editForm.convocationNoticeDate : null,
        convocationSource: editForm.convocationSource,
        convocationMeetingLimit:
          editForm.sessionType === "extraordinaria" ? Number(editForm.convocationMeetingLimit) || 6 : null,
        notes: editForm.notes,
      });
      if (!res.success) {
        setFormError(res.error || "Erro ao editar sessão plenária.");
        return;
      }
      setEditingSession(null);
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteOrCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await deleteOrCancelPlenarySessionAction(deleteTarget.id, deleteMode, deleteReason);
      if (!res.success) {
        setFormError(res.error || "Não foi possível processar cancelamento/exclusão.");
        return;
      }
      setDeleteTarget(null);
      setDeleteReason("");
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreSession = async (sessionId: string) => {
    if (!organization?.id) return;
    setSaving(true);
    try {
      const res = await restoreLegislativeEntityAction(organization.id, "plenary_session", sessionId);
      if (!res.success) {
        setError(res.error || "Não foi possível restaurar a sessão.");
        return;
      }
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    const parsedDate = new Date(form.scheduledFor);
    if (Number.isNaN(parsedDate.getTime())) {
      setFormError("Data e horário previstos inválidos.");
      return;
    }
    setSaving(true);
    setFormError(null);
    setWarningMsg(null);
    try {
      const res = await createPlenarySessionAction(organization.id, {
        sessionType: form.sessionType,
        sessionNumber: Number(form.sessionNumber) || 1,
        sessionYear: Number(form.sessionYear) || new Date().getFullYear(),
        title: form.title,
        scheduledFor: parsedDate.toISOString(),
        convocationNoticeDate:
          form.sessionType === "extraordinaria" ? form.convocationNoticeDate : undefined,
        convocationSource: form.convocationSource,
        convocationMeetingLimit:
          form.sessionType === "extraordinaria" ? Number(form.convocationMeetingLimit) || 6 : undefined,
        includeVice2: form.includeVice2,
        targetBiennium: form.targetBiennium,
        presetId: form.presetId || null,
        initialAgendaItemIds: form.initialAgendaItemIds,
        notes: form.notes,
      });
      if (!res.success) {
        setFormError(res.error || "Erro ao criar sessão plenária.");
        return;
      }
      if (res.warning) setWarningMsg(res.warning);
      setIsCreateOpen(false);
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const canControl =
    Boolean(context?.caller_can_manage_chamber) ||
    Boolean(context?.caller_is_active_president);

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Gestão Legislativa", href: "/legislativo" },
        { label: "Plenário Digital & Telões", current: true },
      ]}
      topbarActions={(() => {
        const prioritizedSession =
          sessions.find((s) => s.status === "in_voting") ||
          sessions.find((s) => s.status === "open") ||
          sessions.find((s) => s.status === "suspended") ||
          sessions.find((s) => s.status === "scheduled") ||
          null;
        const qsSuffix =
          prioritizedSession
            ? `?sessionId=${prioritizedSession.id}${prioritizedSession.display_access_token ? `&token=${prioritizedSession.display_access_token}` : ""}`
            : "";
        return (
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/legislativo">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1.5" /> Legislativo
            </Button>
          </Link>
          {effectiveChamberSlug ? (
            <Link href={`/painel/${effectiveChamberSlug}/principal${qsSuffix}`} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary" size="sm">
                <Tv2 className="h-4 w-4 mr-1.5" /> Telão Principal
              </Button>
            </Link>
          ) : (
            <Button variant="secondary" size="sm" disabled>
              <Tv2 className="h-4 w-4 mr-1.5" /> Telão Principal
            </Button>
          )}
          {effectiveChamberSlug ? (
            <Link href={`/painel/${effectiveChamberSlug}/suporte${qsSuffix}`} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary" size="sm">
                <Monitor className="h-4 w-4 mr-1.5" /> Telão Suporte
              </Button>
            </Link>
          ) : (
            <Button variant="secondary" size="sm" disabled>
              <Monitor className="h-4 w-4 mr-1.5" /> Telão Suporte
            </Button>
          )}
          <Link href={prioritizedSession ? `/plenario/votar?sessionId=${prioritizedSession.id}` : "/plenario/votar"}>
            <Button variant="secondary" size="sm">
              <Vote className="h-4 w-4 mr-1.5" /> Terminal de Voto
            </Button>
          </Link>
          <Link href="/legislativo/livros">
            <Button variant="secondary" size="sm">
              Livros &amp; Atas
            </Button>
          </Link>
          <Link href="/legislativo/historico">
            <Button variant="secondary" size="sm">
              <History className="h-4 w-4 mr-1.5" /> Histórico &amp; Memória
            </Button>
          </Link>
          {canControl && context?.has_chamber && (
            <Button variant="primary" size="sm" onClick={() => handleOpenCreate("ordinaria")}>
              <Plus className="h-4 w-4 mr-1.5" /> Nova Sessão
            </Button>
          )}
        </div>
        );
      })()}
    >
      <div className="space-y-6">
        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {warningMsg && (
          <NoticeBanner variant="warning">
            <strong>Alerta Regimental de Prazo:</strong> {warningMsg}
          </NoticeBanner>
        )}

        {loading ? (
          <SkeletonLoader count={5} />
        ) : !context?.has_chamber ? (
          <NoticeBanner variant="warning">
            <strong>Câmara Municipal não vinculada:</strong> Vincule este gabinete a uma Câmara Municipal no Painel Master para acessar as sessões do Plenário Digital.
          </NoticeBanner>
        ) : (
          <>
            {/* Resumo institucional */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Card>
                <CardContent className="pt-4">
                  <div className="text-[11px] uppercase font-semibold text-muted">Câmara Vinculada</div>
                  <div className="text-sm font-bold text-ink mt-1">{context.chamber?.name}</div>
                  <div className="text-xs text-muted mt-1">
                    {context.legislature?.name} · {context.legislature?.total_seats || 15} cadeiras
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-[11px] uppercase font-semibold text-muted">Presidência & Transição</div>
                  <div className="text-sm font-bold text-ink mt-1 flex items-center gap-1.5">
                    <Crown className="h-4 w-4 text-[#C6A23D]" />
                    {context.active_president?.parliamentary_name || "Aguardando exercício"}
                  </div>
                  <div className="text-xs text-muted mt-1">
                    {context.scheduled_next_president
                      ? `2º Biênio (${context.scheduled_next_president.starts_on}): ${context.scheduled_next_president.parliamentary_name}`
                      : "Comando da Mesa Diretora"}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-[11px] uppercase font-semibold text-muted">Vereadores Habilitados</div>
                  <div className="text-lg font-bold text-ink mt-1 flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#176B52]" />
                    {councilors.filter((c) => c.is_voting_active).length} /{" "}
                    {context.legislature?.total_seats || 15}
                  </div>
                  {canControl && (
                    <div className="text-[11px] font-semibold text-emerald-700 mt-0.5 flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 inline-block" />
                      {onlineCouncilorsCount} online agora no portal
                    </div>
                  )}
                  <Link
                    href="/legislativo/vereadores"
                    className="text-xs text-[#176B52] hover:underline mt-1 inline-block"
                  >
                    Gerenciar cadeiras e Mesa Diretora
                  </Link>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-[11px] uppercase font-semibold text-muted">Atalho Eleição da Mesa</div>
                  <p className="text-xs text-muted mt-1">
                    Posse, Diploma, Declaração de Bens (`LOM Art. 182`) e 1º/2º Escrutínio Secreto (`RI Art. 8º`).
                  </p>
                  {canControl && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="mt-2 w-full"
                      onClick={() => handleOpenCreate("eleicao_mesa")}
                    >
                      <Crown className="h-3.5 w-3.5 mr-1.5" /> Abrir Eleição da Mesa
                    </Button>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Lista de sessões */}
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Gavel className="h-4 w-4 text-[#176B52]" />
                      Sessões Plenárias ({sessions.length})
                    </CardTitle>
                    <div className="flex items-center gap-1 ml-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={viewTab === "active" ? "primary" : "ghost"}
                        onClick={() => setViewTab("active")}
                      >
                        Ativas &amp; Histórico ({sessions.length})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={viewTab === "trash" ? "secondary" : "ghost"}
                        onClick={() => setViewTab("trash")}
                      >
                        Arquivadas / Lixeira ({archivedSessions.length})
                      </Button>
                    </div>
                  </div>
                  <span className="text-xs text-muted">
                    {(() => {
                      const seats = context?.legislature?.total_seats || 15;
                      const q = getQuorumThresholds(seats);
                      return `Quórum (${seats} cadeiras): 1/3 = ${q.oneThird} · Maioria Absoluta = ${q.absoluteMajority} · 2/3 = ${q.twoThirds}`;
                    })()}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {viewTab === "trash" ? (
                  archivedSessions.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line p-8 text-center text-xs text-muted">
                      Nenhuma sessão movida para a lixeira. Todas as exclusões ficam auditadas e restauráveis em{" "}
                      <Link href="/legislativo/historico" className="text-[#176B52] underline">
                        Histórico &amp; Memória
                      </Link>
                      .
                    </div>
                  ) : (
                    archivedSessions.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-xl border border-line bg-surface-muted/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="red">Arquivada / Lixeira</Badge>
                            <Badge variant="neutral">
                              {PLENARY_SESSION_TYPE_LABELS[s.session_type]} nº {s.session_number}/{s.session_year}
                            </Badge>
                          </div>
                          <div className="text-sm font-semibold text-ink">{s.title}</div>
                          {s.delete_reason && (
                            <div className="text-muted">Motivo: {s.delete_reason}</div>
                          )}
                        </div>
                        {canControl && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={saving}
                            onClick={() => void handleRestoreSession(s.id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5 mr-1" /> Restaurar Sessão
                          </Button>
                        )}
                      </div>
                    ))
                  )
                ) : sessions.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-line p-8 text-center text-xs text-muted">
                    Nenhuma sessão plenária criada ainda. Clique em <strong>Nova Sessão</strong> para abrir uma Reunião Ordinária, Extraordinária ou a Eleição da Mesa Diretora.
                  </div>
                ) : (
                  sessions.map((s) => {
                    const st = STATUS_BADGE[s.status] ?? { label: s.status, variant: "neutral" as const };
                    return (
                      <div
                        key={s.id}
                        className="rounded-xl border border-line bg-surface-muted/40 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={st.variant}>{st.label}</Badge>
                            <Badge variant="neutral">
                              {PLENARY_SESSION_TYPE_LABELS[s.session_type]} nº {s.session_number}/{s.session_year}
                            </Badge>
                            {s.is_secret_session && (
                              <Badge variant="red">
                                <Lock className="h-3 w-3 mr-1" /> Sessão Secreta
                              </Badge>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-ink">{s.title}</div>
                          {s.session_summary && (
                            <p className="text-xs text-muted line-clamp-2">{s.session_summary}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted">
                            <span className="flex items-center gap-1">
                              <CalendarClock className="h-3.5 w-3.5" />
                              {new Date(s.scheduled_for).toLocaleString("pt-BR")}
                            </span>
                            {canControl && (
                              <span className="flex items-center gap-1 font-mono text-ink bg-surface px-2 py-0.5 rounded border border-line">
                                <KeyRound className="h-3 w-3 text-[#C6A23D]" />
                                PIN Presença/TV: <strong>{s.attendance_pin}</strong>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {effectiveChamberSlug ? (
                            <Link href={`/painel/${effectiveChamberSlug}/principal?sessionId=${s.id}&token=${s.display_access_token}`} target="_blank" rel="noopener noreferrer">
                              <Button variant="ghost" size="sm">
                                <Tv2 className="h-3.5 w-3.5 mr-1" /> Telão Principal
                                <ExternalLink className="h-3 w-3 ml-1 opacity-60" />
                              </Button>
                            </Link>
                          ) : (
                            <Button variant="ghost" size="sm" disabled>
                              <Tv2 className="h-3.5 w-3.5 mr-1" /> Telão Principal
                            </Button>
                          )}
                          {effectiveChamberSlug ? (
                            <Link href={`/painel/${effectiveChamberSlug}/suporte?sessionId=${s.id}&token=${s.display_access_token}`} target="_blank" rel="noopener noreferrer">
                              <Button variant="ghost" size="sm">
                                <Monitor className="h-3.5 w-3.5 mr-1" /> Telão Suporte
                                <ExternalLink className="h-3 w-3 ml-1 opacity-60" />
                              </Button>
                            </Link>
                          ) : (
                            <Button variant="ghost" size="sm" disabled>
                              <Monitor className="h-3.5 w-3.5 mr-1" /> Telão Suporte
                            </Button>
                          )}
                          <Link href={`/plenario/votar?sessionId=${s.id}`}>
                            <Button variant="secondary" size="sm">
                              <Vote className="h-3.5 w-3.5 mr-1" /> Votar
                            </Button>
                          </Link>
                          <a
                            href={`/api/legislative/sessions/${s.id}/report?format=pdf&regenerate=1`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Baixar Relatório Oficial da Sessão em PDF"
                          >
                            <Button type="button" variant="ghost" size="sm">
                              <FileText className="h-3.5 w-3.5 mr-1" /> Relatório
                            </Button>
                          </a>
                          {canControl && (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                title="Editar dados da sessão"
                                onClick={() => handleOpenEdit(s)}
                              >
                                <Edit3 className="h-3.5 w-3.5 mr-1" /> Editar
                              </Button>
                              {s.status !== "closed" && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  title="Cancelar ou excluir sessão"
                                  onClick={() => {
                                    setDeleteTarget(s);
                                    setDeleteMode(s.status === "cancelled" ? "soft_delete" : "cancel");
                                    setDeleteReason("");
                                    setFormError(null);
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red" />
                                </Button>
                              )}
                              <Link href={`/legislativo/plenario/${s.id}/mesa`}>
                                <Button variant="primary" size="sm">
                                  <Gavel className="h-3.5 w-3.5 mr-1" /> Conduzir Mesa
                                </Button>
                              </Link>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* Modal Criar Nova Sessão */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Abrir Nova Sessão Plenária"
        description="A lista dos vereadores ativos e o PIN de presença/pareamento dos Telões serão gerados automaticamente."
      >
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          {formError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/10 text-red">{formError}</div>
          )}
          {extraordinaryWarning && (
            <NoticeBanner variant="warning">
              <strong>Prazo Regimental (LOM Art. 21 § 3º / RI Art. 24):</strong> {extraordinaryWarning}
            </NoticeBanner>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Tipo de Sessão *"
              value={form.sessionType}
              onChange={(e) => setForm({ ...form, sessionType: e.target.value as PlenarySessionType })}
              options={Object.entries(PLENARY_SESSION_TYPE_LABELS).map(([k, v]) => ({
                value: k,
                label: v,
              }))}
            />
            <Input
              label="Número *"
              type="number"
              min={1}
              value={form.sessionNumber}
              onChange={(e) => setForm({ ...form, sessionNumber: e.target.value })}
              required
            />
            <Input
              label="Ano *"
              type="number"
              min={1990}
              max={2100}
              value={form.sessionYear}
              onChange={(e) => setForm({ ...form, sessionYear: e.target.value })}
              required
            />
          </div>

          <Input
            label="Título / Identificação Oficial *"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            required
          />

          <Input
            label="Data e Horário Previsto (Padrão 20:30 — RI Art. 22) *"
            type="datetime-local"
            value={form.scheduledFor}
            onChange={(e) => setForm({ ...form, scheduledFor: e.target.value })}
            required
          />

          {form.sessionType === "extraordinaria" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-line p-3 bg-surface-muted/40">
              <Input
                label="Data da Convocação (mín. 5d) *"
                type="date"
                value={form.convocationNoticeDate}
                onChange={(e) => setForm({ ...form, convocationNoticeDate: e.target.value })}
              />
              <Select
                label="Autoridade Convocante"
                value={form.convocationSource}
                onChange={(e) =>
                  setForm({
                    ...form,
                    convocationSource: e.target.value as "regimental" | "prefeito" | "presidente" | "terco_vereadores",
                  })
                }
                options={[
                  { value: "presidente", label: "Presidente da Câmara" },
                  { value: "prefeito", label: "Prefeito Municipal" },
                  { value: "terco_vereadores", label: `1/3 dos Vereadores (${getQuorumThresholds(context?.legislature?.total_seats || 15).oneThird})` },
                ]}
              />
              <Input
                label="Limite Reuniões (RI Art. 24)"
                type="number"
                min={1}
                max={6}
                value={form.convocationMeetingLimit}
                onChange={(e) => setForm({ ...form, convocationMeetingLimit: e.target.value })}
              />
            </div>
          )}

          {(form.sessionType === "eleicao_mesa" || form.sessionType === "preparatoria_posse") && (
            <div className="space-y-3 rounded-lg border border-[#C6A23D]/40 bg-[#C6A23D]/5 p-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Período Alvo da Mesa *"
                  value={form.targetBiennium}
                  onChange={(e) => setForm({ ...form, targetBiennium: e.target.value })}
                  options={buildLegislatureTermPeriods(
                    context?.legislature?.starts_on,
                    context?.legislature?.ends_on,
                    context?.governance_config?.mesa_term_years ?? 2
                  ).map((p, idx) => ({
                    value: p,
                    label:
                      context?.governance_config?.mesa_term_years === 1
                        ? `${idx + 1}º Ano (${p})`
                        : `${idx + 1}º Biênio (${p})`,
                  }))}
                />
                <label className="flex items-center gap-2 pt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.includeVice2}
                    onChange={(e) => setForm({ ...form, includeVice2: e.target.checked })}
                    className="accent-[#176B52]"
                  />
                  <span>Incluir 2º Vice-Presidente nesta eleição</span>
                </label>
              </div>
              <p className="text-[11px] text-muted">
                Desmarque para adotar Mesa Diretora sem 2º Vice-Presidente. Os cargos habilitados serão incluídos automaticamente na pauta de escrutínio secreto.
              </p>
            </div>
          )}

          {displayPresets.length > 0 && (
            <Select
              label="Preset Visual do Telão (Opcional)"
              value={form.presetId}
              onChange={(e) => setForm({ ...form, presetId: e.target.value })}
            >
              <option value="">Padrão inicial do Plenário</option>
              {displayPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.panel_layout === "led_almg" ? "Painel LED" : "Clássico"})
                </option>
              ))}
            </Select>
          )}

          {form.sessionType !== "eleicao_mesa" &&
            form.sessionType !== "preparatoria_posse" &&
            availableItems.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-line bg-surface-muted/30 p-3">
                <div className="font-semibold text-ink">
                  Vincular Matérias Iniciais à Pauta ({form.initialAgendaItemIds.length} selecionadas)
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                  {availableItems.slice(0, 20).map((it) => {
                    const checked = form.initialAgendaItemIds.includes(it.id);
                    return (
                      <label
                        key={it.id}
                        className="flex items-start gap-2 rounded p-1.5 hover:bg-card cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setForm((prev) => ({
                              ...prev,
                              initialAgendaItemIds: checked
                                ? prev.initialAgendaItemIds.filter((id) => id !== it.id)
                                : [...prev.initialAgendaItemIds, it.id],
                            }))
                          }
                          className="accent-[#176B52] mt-0.5"
                        />
                        <span className="truncate">
                          <strong>
                            {it.number}/{it.year}
                          </strong>{" "}
                          — {it.title}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

          <Textarea
            label="Notas Regimentais / Observações da Convocação"
            rows={2}
            placeholder="Ex.: Pauta prioritária da Ordem do Dia, avisos da Presidência..."
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsCreateOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Criando Sessão..." : "Criar Sessão Plenária"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Sessão */}
      <Modal
        isOpen={Boolean(editingSession)}
        onClose={() => setEditingSession(null)}
        title={`Editar Sessão — ${editingSession?.title || ""}`}
      >
        <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
          {formError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/10 text-red">{formError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Tipo de Sessão *"
              value={editForm.sessionType}
              onChange={(e) =>
                setEditForm({ ...editForm, sessionType: e.target.value as PlenarySessionType })
              }
              options={Object.entries(PLENARY_SESSION_TYPE_LABELS).map(([k, v]) => ({
                value: k,
                label: v,
              }))}
            />
            <Input
              label="Número *"
              type="number"
              min={1}
              value={editForm.sessionNumber}
              onChange={(e) => setEditForm({ ...editForm, sessionNumber: e.target.value })}
              required
            />
            <Input
              label="Ano *"
              type="number"
              min={1990}
              max={2100}
              value={editForm.sessionYear}
              onChange={(e) => setEditForm({ ...editForm, sessionYear: e.target.value })}
              required
            />
          </div>
          <Input
            label="Título Oficial *"
            value={editForm.title}
            onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
            required
          />
          <Input
            label="Data e Horário Previsto *"
            type="datetime-local"
            value={editForm.scheduledFor}
            onChange={(e) => setEditForm({ ...editForm, scheduledFor: e.target.value })}
            required
          />
          {editForm.sessionType === "extraordinaria" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-gold/30 bg-gold/5 p-2.5">
              <Input
                label="Data do Edital"
                type="date"
                value={editForm.convocationNoticeDate}
                onChange={(e) => setEditForm({ ...editForm, convocationNoticeDate: e.target.value })}
              />
              <Select
                label="Origem da Convocação"
                value={editForm.convocationSource}
                onChange={(e) =>
                  setEditForm({
                    ...editForm,
                    convocationSource: e.target.value as "regimental" | "prefeito" | "presidente" | "terco_vereadores",
                  })
                }
                options={[
                  { value: "presidente", label: "Presidente da Câmara" },
                  { value: "prefeito", label: "Prefeito(a)" },
                  { value: "terco_vereadores", label: "1/3 dos Vereadores" },
                  { value: "regimental", label: "Regimental" },
                ]}
              />
              <Input
                label="Limite de Reuniões"
                type="number"
                min={1}
                max={30}
                value={editForm.convocationMeetingLimit}
                onChange={(e) => setEditForm({ ...editForm, convocationMeetingLimit: e.target.value })}
              />
            </div>
          )}
          <Textarea
            label="Observações / Notas Regimentais"
            rows={2}
            value={editForm.notes}
            onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditingSession(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Cancelar / Excluir Sessão com Motivo */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Gerenciar Encerramento / Exclusão — ${deleteTarget?.title || ""}`}
        description="A remoção preserva a linha do tempo auditável e permite restauração posterior pela aba Lixeira ou Histórico."
      >
        <form onSubmit={handleConfirmDeleteOrCancel} className="space-y-3 text-xs">
          {formError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/10 text-red">{formError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDeleteMode("cancel")}
              className={`rounded-lg border p-3 text-left transition cursor-pointer ${
                deleteMode === "cancel"
                  ? "border-amber-500 bg-amber-500/10 text-ink"
                  : "border-line text-muted"
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                <XCircle className="h-3.5 w-3.5 text-amber-500" /> Apenas Cancelar Sessão
              </div>
              <p className="text-[11px] mt-1">
                Mantém a sessão visível na lista principal com status Cancelada.
              </p>
            </button>
            <button
              type="button"
              onClick={() => setDeleteMode("soft_delete")}
              className={`rounded-lg border p-3 text-left transition cursor-pointer ${
                deleteMode === "soft_delete"
                  ? "border-red bg-red/10 text-ink"
                  : "border-line text-muted"
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                <Trash2 className="h-3.5 w-3.5 text-red" /> Mover para Lixeira
              </div>
              <p className="text-[11px] mt-1">
                Oculta da lista ativa mantendo auditoria e opção de restaurar.
              </p>
            </button>
          </div>
          <Input
            label="Motivo / Despacho da Presidência"
            placeholder="Ex.: Falta de quórum de abertura ou sessão duplicada"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={saving}>
              {saving
                ? "Processando..."
                : deleteMode === "cancel"
                  ? "Confirmar Cancelamento"
                  : "Mover para Lixeira"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
