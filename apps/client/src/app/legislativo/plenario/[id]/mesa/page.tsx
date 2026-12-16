"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ClientShell } from "../../../../../components/client-shell";
import { useOrganization } from "../../../../../lib/tenant/context";
import { createClient } from "../../../../../lib/supabase/client";
import {
  addPlenaryAgendaItemAction,
  castPlenaryVoteAction,
  controlPlenaryVotingAction,
  deletePlenaryAgendaItemAction,
  getCurrentNetworkIpAction,
  getPlenarySessionBundleAction,
  listPlenarySessionsAction,
  managePlenarySpeakerAction,
  markPlenaryAttendanceAction,
  updatePlenarySessionStateAction,
} from "../../../../../lib/actions/plenary";
import {
  PLENARY_AGENDA_KIND_LABELS,
  PLENARY_SESSION_TYPE_LABELS,
  PLENARY_SPEECH_PRESETS,
  formatDynamicQuorumLabel,
  getQuorumThresholds,
} from "../../../../../lib/legislative/plenary-rules";
import {
  LED_PRESENCE_THEMES,
  normalizePanelConfig,
} from "../../../../../lib/legislative/plenary-led-utils";
import { PlenaryCountdown } from "../../../../../components/plenary/plenary-countdown";
import { MesaElectionPanel } from "../../../../../components/plenary/mesa-election-panel";
import { MesaNormProjector } from "../../../../../components/plenary/mesa-norm-projector";
import type {
  ChamberCouncilor,
  ChamberGovernanceConfig,
  ChamberLegislature,
  ChamberMesaTerm,
  NormNode,
  PlenaryAgendaItem,
  PlenaryAgendaItemKind,
  PlenaryAttendance,
  PlenaryAttendanceStatus,
  PlenaryBroadcastSourceType,
  PlenaryDisplayMode,
  PlenaryMesaCandidate,
  PlenaryPanelBottomMode,
  PlenaryPanelLayout,
  PlenaryPresenceColorTheme,
  PlenarySecretReceipt,
  PlenarySession,
  PlenarySessionPhase,
  PlenarySessionStatus,
  PlenarySpeaker,
  PlenarySpeechKind,
  PlenaryVote,
  PlenaryVoteChoice,
  PlenaryVotingMode,
  QuorumRule,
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
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Crown,
  ExternalLink,
  Gavel,
  Lock,
  Mic,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Tv2,
  Video,
  Users,
  Vote,
} from "lucide-react";

type MesaTab = "pauta" | "tribuna" | "eleicao" | "normas";

interface AvailableLegislativeOption {
  id: string;
  number: string;
  year: number;
  title: string;
  summary: string;
  type: string;
  quorum_rule: string | null;
  turns_required: number | null;
  authorship: string | null;
  author_councilor_id: string | null;
  content: string | null;
  ai_summary: string | null;
}

export default function PlenaryMesaConsolePage() {
  const params = useParams<{ id: string }>();
  const sessionId = params?.id || "";
  const { organization } = useOrganization();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<MesaTab>("pauta");

  const [session, setSession] = useState<PlenarySession | null>(null);
  const [chamber, setChamber] = useState<{ id: string; name: string; slug: string } | null>(null);
  const [legislature, setLegislature] = useState<ChamberLegislature | null>(null);
  const [governanceConfig, setGovernanceConfig] = useState<ChamberGovernanceConfig | null>(null);
  const [councilors, setCouncilors] = useState<ChamberCouncilor[]>([]);
  const [attendance, setAttendance] = useState<PlenaryAttendance[]>([]);
  const [agendaItems, setAgendaItems] = useState<PlenaryAgendaItem[]>([]);
  const [votes, setVotes] = useState<PlenaryVote[]>([]);
  const [secretReceipts, setSecretReceipts] = useState<PlenarySecretReceipt[]>([]);
  const [speakers, setSpeakers] = useState<PlenarySpeaker[]>([]);
  const [mesaCandidates, setMesaCandidates] = useState<PlenaryMesaCandidate[]>([]);
  const [mesaTerms, setMesaTerms] = useState<ChamberMesaTerm[]>([]);
  const [projectedNormNode, setProjectedNormNode] = useState<NormNode | null>(null);
  const [availableItems, setAvailableItems] = useState<AvailableLegislativeOption[]>([]);

  const [isAddItemOpen, setIsAddItemOpen] = useState(false);
  const [selectedExistingId, setSelectedExistingId] = useState("");
  const [agendaForm, setAgendaForm] = useState({
    itemKind: "propositura" as PlenaryAgendaItemKind,
    parentAgendaItemId: "",
    codeLabel: "",
    title: "",
    summary: "",
    authorName: "",
    authorCouncilorId: "",
    quorumRule: "maioria_simples" as QuorumRule,
    votingMode: "nominal" as PlenaryVotingMode,
    turnNumber: "1" as "1" | "2",
    cljrOpinion: "favoravel",
    financeOpinion: "favoravel",
    originalText: "",
    proposedText: "",
  });

  const [speakerForm, setSpeakerForm] = useState({
    councilorId: "",
    speakerName: "",
    speechKind: "grande_expediente" as PlenarySpeechKind,
    topic: "",
  });

  const [ledForm, setLedForm] = useState({
    broadcastSourceType: "none" as PlenaryBroadcastSourceType,
    broadcastUrl: "",
    tickerCustomText: "",
    bottomPanelMode: "pauta" as PlenaryPanelBottomMode,
  });

  const loadBundle = useCallback(async () => {
    if (!sessionId) return;
    const res = await getPlenarySessionBundleAction(sessionId);
    if (!res.success || !res.session) {
      setError(res.error || "Não foi possível carregar o console da Mesa.");
      setLoading(false);
      return;
    }
    setSession(res.session);
    const normPanel = normalizePanelConfig(res.session.panel_config);
    setLedForm({
      broadcastSourceType: normPanel.broadcast_source_type,
      broadcastUrl: normPanel.broadcast_url || "",
      tickerCustomText: normPanel.ticker_custom_text || "",
      bottomPanelMode: normPanel.bottom_panel_mode,
    });
    setChamber(res.chamber ?? null);
    setLegislature(res.legislature ?? null);
    setGovernanceConfig(res.governanceConfig ?? null);
    setCouncilors(res.councilors ?? []);
    setAttendance(res.attendance ?? []);
    setAgendaItems(res.agendaItems ?? []);
    setVotes(res.votes ?? []);
    setSecretReceipts(res.secretReceipts ?? []);
    setSpeakers(res.speakers ?? []);
    setMesaCandidates(res.mesaCandidates ?? []);
    setMesaTerms(res.mesaTerms ?? []);
    setProjectedNormNode(res.projectedNormNode ?? null);
    if (res.session.session_type === "eleicao_mesa" || res.session.session_type === "preparatoria_posse") {
      setActiveTab((prev) => (prev === "pauta" ? "eleicao" : prev));
    }
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  useEffect(() => {
    if (!organization?.id) return;
    listPlenarySessionsAction(organization.id).then((r) => {
      if (r.success && r.legislativeItems) {
        setAvailableItems(r.legislativeItems);
      }
    });
  }, [organization?.id]);

  // Supabase Realtime (Broadcast + Postgres Changes)
  useEffect(() => {
    if (!sessionId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`plenary:${sessionId}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "sync" }, () => {
        void loadBundle();
      })
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_sessions", filter: `id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_attendance", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_agenda_items", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_votes", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_secret_receipts", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_speakers", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [sessionId, loadBundle]);

  const totalSeats = legislature?.total_seats || 15;
  const thresholds = getQuorumThresholds(totalSeats);
  const attendanceMap = useMemo(
    () => new Map(attendance.map((a) => [a.councilor_id, a])),
    [attendance]
  );
  const presentCount = useMemo(
    () => attendance.filter((a) => a.status === "presente").length,
    [attendance]
  );

  const activeItem = useMemo(
    () => agendaItems.find((a) => a.id === session?.active_agenda_item_id) ?? agendaItems[0] ?? null,
    [agendaItems, session?.active_agenda_item_id]
  );

  const activeVotesByCouncilor = useMemo(() => {
    const map = new Map<string, PlenaryVote>();
    if (!activeItem) return map;
    for (const v of votes) {
      if (v.agenda_item_id === activeItem.id) map.set(v.councilor_id, v);
    }
    return map;
  }, [votes, activeItem]);

  const activeSecretReceiptIds = useMemo(() => {
    const set = new Set<string>();
    if (!activeItem) return set;
    for (const r of secretReceipts) {
      if (r.agenda_item_id === activeItem.id) set.add(r.councilor_id);
    }
    return set;
  }, [secretReceipts, activeItem]);

  const presidingAuthorConflict = Boolean(
    activeItem?.author_councilor_id &&
      session?.presiding_councilor_id &&
      activeItem.author_councilor_id === session.presiding_councilor_id
  );

  const runSessionPatch = async (patch: Parameters<typeof updatePlenarySessionStateAction>[1], msg?: string) => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updatePlenarySessionStateAction(session.id, patch);
      if (!res.success) {
        setError(res.error || "Falha ao atualizar estado do Plenário.");
        return;
      }
      if (msg) setFeedback(msg);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleAttendanceToggle = async (councilorId: string, nextStatus: PlenaryAttendanceStatus) => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const res = await markPlenaryAttendanceAction(session.id, {
        councilorId,
        status: nextStatus,
        via: "mesa",
      });
      if (!res.success) setError(res.error || "Erro ao atualizar presença.");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleSelectExistingProposal = (itemId: string) => {
    setSelectedExistingId(itemId);
    const found = availableItems.find((i) => i.id === itemId);
    if (!found) return;
    setAgendaForm((prev) => ({
      ...prev,
      codeLabel: `${found.number}/${found.year}`,
      title: found.title,
      summary: found.ai_summary || found.summary,
      authorName: found.authorship || "Parlamentar",
      authorCouncilorId: found.author_councilor_id || "",
      quorumRule: (found.quorum_rule as QuorumRule) || "maioria_simples",
      turnNumber: found.turns_required === 2 ? "2" : "1",
      originalText: found.content || "",
      proposedText: found.content || "",
    }));
  };

  const handleCreateAgendaItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const commList =
        governanceConfig?.permanent_commissions && governanceConfig.permanent_commissions.length > 0
          ? governanceConfig.permanent_commissions
          : [
              "Comissão de Legislação, Justiça e Redação",
              "Comissão de Finanças, Orçamento e Contas",
            ];
      const res = await addPlenaryAgendaItemAction(session.id, {
        legislativeItemId: selectedExistingId || null,
        parentAgendaItemId: agendaForm.parentAgendaItemId || null,
        itemKind: agendaForm.itemKind,
        codeLabel: agendaForm.codeLabel,
        title: agendaForm.title,
        summary: agendaForm.summary,
        authorName: agendaForm.authorName,
        authorCouncilorId: agendaForm.authorCouncilorId || null,
        originalText: agendaForm.originalText,
        proposedText: agendaForm.proposedText,
        commissionOpinions: [
          {
            commission: commList[0] || "Comissão de Legislação, Justiça e Redação",
            status: agendaForm.cljrOpinion as "favoravel" | "contrario" | "com_emendas" | "pendente",
          },
          {
            commission: commList[1] || "Comissão de Finanças e Orçamento",
            status: agendaForm.financeOpinion as "favoravel" | "contrario" | "com_emendas" | "pendente",
          },
        ],
        quorumRule: agendaForm.quorumRule,
        votingMode: agendaForm.votingMode,
        turnNumber: agendaForm.turnNumber === "2" ? 2 : 1,
      });

      if (!res.success) {
        setError(res.error || "Erro ao inserir item na pauta.");
        return;
      }
      if (res.presidencyConflictWarning) {
        setFeedback(res.presidencyConflictWarning);
      } else {
        setFeedback(`Matéria "${agendaForm.codeLabel}" adicionada à pauta.`);
      }
      setIsAddItemOpen(false);
      setSelectedExistingId("");
      setAgendaForm({
        itemKind: "propositura",
        parentAgendaItemId: "",
        codeLabel: "",
        title: "",
        summary: "",
        authorName: "",
        authorCouncilorId: "",
        quorumRule: "maioria_simples",
        votingMode: "nominal",
        turnNumber: "1",
        cljrOpinion: "favoravel",
        financeOpinion: "favoravel",
        originalText: "",
        proposedText: "",
      });
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleVotingControl = async (
    itemId: string,
    op: Parameters<typeof controlPlenaryVotingAction>[1]
  ) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await controlPlenaryVotingAction(itemId, op);
      if (!res.success) {
        setError(res.error || "Erro na condução da votação.");
        return;
      }
      if ("summary" in res && res.summary) setFeedback(res.summary);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleBenchVote = async (councilorId: string, choice: PlenaryVoteChoice) => {
    if (!activeItem) return;
    setBusy(true);
    setError(null);
    try {
      const res = await castPlenaryVoteAction(activeItem.id, {
        choice,
        councilorIdOverride: councilorId,
        asTiebreak: activeItem.voting_status === "awaiting_tiebreak",
      });
      if (!res.success) setError(res.error || "Não foi possível lançar voto.");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleQueueSpeaker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const cou = councilors.find((c) => c.id === speakerForm.councilorId);
      const res = await managePlenarySpeakerAction(session.id, "queue", {
        councilorId: speakerForm.councilorId || undefined,
        speakerName: speakerForm.speakerName || cou?.parliamentary_name || "",
        speechKind: speakerForm.speechKind,
        topic: speakerForm.topic,
      });
      if (!res.success) {
        setError(res.error || "Erro ao inscrever orador.");
        return;
      }
      setSpeakerForm({ councilorId: "", speakerName: "", speechKind: "grande_expediente", topic: "" });
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  if (loading || !session) {
    return (
      <ClientShell
        breadcrumbs={[
          { label: "Início", href: "/dashboard" },
          { label: "Plenário Digital", href: "/legislativo/plenario" },
          { label: "Console da Mesa", current: true },
        ]}
      >
        <SkeletonLoader count={6} />
      </ClientShell>
    );
  }

  const chamberSlug = chamber?.slug || organization?.slug || "";

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Plenário Digital", href: "/legislativo/plenario" },
        { label: session.title, current: true },
      ]}
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/legislativo/plenario">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1" /> Sessões
            </Button>
          </Link>
          <Link
            href={`/painel/${chamberSlug}/principal?sessionId=${session.id}&token=${session.display_access_token}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="secondary" size="sm">
              <Tv2 className="h-4 w-4 mr-1" /> Telão Principal
              <ExternalLink className="h-3 w-3 ml-1" />
            </Button>
          </Link>
          <Link
            href={`/painel/${chamberSlug}/suporte?sessionId=${session.id}&token=${session.display_access_token}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="secondary" size="sm">
              <Monitor className="h-4 w-4 mr-1" /> Telão Suporte
              <ExternalLink className="h-3 w-3 ml-1" />
            </Button>
          </Link>
          <Link href={`/plenario/votar?sessionId=${session.id}`}>
            <Button variant="primary" size="sm">
              <Vote className="h-4 w-4 mr-1" /> Terminal de Voto
            </Button>
          </Link>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-card p-3.5 text-xs">
          <div>
            <div className="text-sm font-bold text-ink">{session.title}</div>
            <div className="text-muted">
              {chamber?.name || "Câmara Municipal"} · {PLENARY_SESSION_TYPE_LABELS[session.session_type]}
            </div>
          </div>
          <div className="font-mono bg-surface-muted border border-line px-3 py-1 rounded-lg text-ink">
            PIN Presença/TV: <strong>{session.attendance_pin}</strong>
          </div>
        </div>
        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {feedback && (
          <NoticeBanner variant="info">
            <strong>Registro do Plenário:</strong> {feedback}
          </NoticeBanner>
        )}
        {presidingAuthorConflict && (
          <NoticeBanner variant="warning">
            <strong>Substituição Automática na Presidência (RI Art. 85):</strong> O Presidente em exercício é autor da proposição em destaque. Selecione o 1º Vice-Presidente em &quot;Presidente em Exercício&quot; antes de abrir a votação.
          </NoticeBanner>
        )}

        {/* Barra de Controle Geral da Sessão & Modo dos Telões */}
        <Card>
          <CardContent className="pt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <Select
              label="Status da Sessão"
              value={session.status}
              disabled={busy}
              onChange={(e) => void runSessionPatch({ status: e.target.value as PlenarySessionStatus })}
              options={[
                { value: "scheduled", label: "Agendada" },
                { value: "open", label: "Aberta / Em Curso" },
                { value: "in_voting", label: "Em Votação" },
                { value: "suspended", label: "Suspensa" },
                { value: "closed", label: "Encerrada" },
              ]}
            />
            <Select
              label="Fase Regimental"
              value={session.current_phase}
              disabled={busy}
              onChange={(e) =>
                void runSessionPatch({ currentPhase: e.target.value as PlenarySessionPhase })
              }
              options={[
                { value: "pequeno_expediente", label: "1. Pequeno Expediente" },
                { value: "ordem_do_dia", label: "2. Ordem do Dia" },
                { value: "grande_expediente", label: "3. Grande Expediente" },
                { value: "eleicao_mesa", label: "Eleição da Mesa" },
                { value: "encerramento", label: "Encerramento" },
              ]}
            />
            <Select
              label="Modo dos Telões"
              value={session.display_mode}
              disabled={busy}
              onChange={(e) =>
                void runSessionPatch({ displayMode: e.target.value as PlenaryDisplayMode })
              }
              options={[
                { value: "pauta", label: "Pauta / Matéria em Tela" },
                { value: "votacao", label: `Placar de Votação (${totalSeats} Cadeiras)` },
                { value: "tribuna", label: "Tribuna & Cronômetro" },
                { value: "norma", label: "Norma LOM / RI Ao Vivo" },
                { value: "eleicao_mesa", label: "Painel Eleição da Mesa" },
                { value: "secreta", label: "Aviso de Sessão Secreta" },
                { value: "intervalo", label: "Intervalo / Suspensão" },
              ]}
            />
            <Select
              label="Presidente em Exercício"
              value={session.presiding_councilor_id || ""}
              disabled={busy}
              onChange={(e) =>
                void runSessionPatch({ presidingCouncilorId: e.target.value || null })
              }
            >
              <option value="">Selecionar condutor...</option>
              {councilors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parliamentary_name}
                </option>
              ))}
            </Select>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={session.is_secret_session ? "danger" : "ghost"}
                size="sm"
                disabled={busy}
                onClick={() =>
                  void runSessionPatch({
                    isSecretSession: !session.is_secret_session,
                    displayMode: !session.is_secret_session ? "secreta" : "pauta",
                  })
                }
              >
                <Lock className="h-3.5 w-3.5 mr-1" />
                {session.is_secret_session ? "Sair Secreta" : "Modo Secreta"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void runSessionPatch(
                    { extensionMinutes: (session.extension_minutes || 0) + 30 },
                    "Sessão prorrogada em +30 minutos (RI Art. 22 § 3º)."
                  )
                }
              >
                +30m ({session.extension_minutes}m)
              </Button>
            </div>
            {/* Presença / Telão & Autenticação */}
            <div className="md:col-span-2 lg:col-span-5 border-t border-line pt-3 mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={session.show_councilor_photos !== false ? "secondary" : "outline"}
                  disabled={busy}
                  onClick={() =>
                    void runSessionPatch(
                      { showCouncilorPhotos: session.show_councilor_photos === false },
                      session.show_councilor_photos === false
                        ? "Fotos dos vereadores reativadas no Telão Principal."
                        : "Fotos ocultadas no Telão: exibindo apenas nome, partido e voto."
                    )
                  }
                >
                  {session.show_councilor_photos !== false
                    ? "Fotos no Telão: Exibindo"
                    : "Fotos no Telão: Ocultas"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={session.require_live_pin_to_vote !== false ? "primary" : "outline"}
                  disabled={busy}
                  onClick={() =>
                    void runSessionPatch(
                      { requireLivePinToVote: session.require_live_pin_to_vote === false },
                      session.require_live_pin_to_vote === false
                        ? "Autenticação presencial por PIN do Telão exigida para votar pelo celular."
                        : "Exigência de PIN rotativo relaxada (validação por chamada aberta)."
                    )
                  }
                >
                  {session.require_live_pin_to_vote !== false
                    ? "Voto Celular: Exige PIN Ao Vivo"
                    : "Voto Celular: Chamada Livre"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={session.show_presence_pin_on_display !== false ? "secondary" : "ghost"}
                  disabled={busy}
                  onClick={() =>
                    void runSessionPatch(
                      { showPresencePinOnDisplay: session.show_presence_pin_on_display === false },
                      "Exibição do PIN nos Telões atualizada."
                    )
                  }
                >
                  {session.show_presence_pin_on_display !== false
                    ? "PIN Visível nos Telões"
                    : "PIN Oculto nos Telões"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void runSessionPatch(
                      { rotateAttendancePin: true },
                      "Novo PIN presencial gerado e atualizado nos Telões em tempo real!"
                    )
                  }
                >
                  Rotacionar PIN Agora ({session.attendance_pin})
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted">
                  {session.allowed_network_ip
                    ? `Wi-Fi restrito: ${session.allowed_network_ip}`
                    : "Wi-Fi: Qualquer rede + PIN"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={async () => {
                    const ipRes = await getCurrentNetworkIpAction();
                    if (!ipRes.ip) {
                      setError("Não foi possível detectar o IP público desta rede (ambiente localhost). Informe manualmente se desejar restringir em produção.");
                      return;
                    }
                    await runSessionPatch(
                      { allowedNetworkIp: ipRes.ip },
                      `Restrição configurada para a rede/IP atual da Câmara (${ipRes.ip}).`
                    );
                  }}
                >
                  Travar Wi-Fi Atual
                </Button>
                {session.allowed_network_ip && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void runSessionPatch(
                        { allowedNetworkIp: null },
                        "Trava de IP removida (4G/Wi-Fi pessoal com PIN do Telão liberado)."
                      )
                    }
                  >
                    Liberar 4G/Redes
                  </Button>
                )}
              </div>
            </div>

            {/* Configuração Painel de LED Estilo ALMG & Transmissão Ao Vivo */}
            <div className="md:col-span-2 lg:col-span-5 border-t border-line pt-3 mt-1 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-ink">
                  <Tv2 className="h-4 w-4 text-green" />
                  <span>Painel de LED do Plenário &amp; Transmissão Ao Vivo</span>
                  <Badge variant={session.panel_layout === "led_almg" ? "green" : "neutral"}>
                    {session.panel_layout === "led_almg" ? "Modo Painel LED Ativo" : "Modo Clássico"}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={session.panel_layout !== "led_almg" ? "primary" : "outline"}
                    disabled={busy}
                    onClick={() =>
                      void runSessionPatch(
                        { panelLayout: "classico" as PlenaryPanelLayout },
                        "Telão Principal alternado para o Layout Clássico (Cards & Placar)."
                      )
                    }
                  >
                    Telão Clássico
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={session.panel_layout === "led_almg" ? "primary" : "outline"}
                    disabled={busy}
                    onClick={() =>
                      void runSessionPatch(
                        { panelLayout: "led_almg" as PlenaryPanelLayout },
                        "Telão Principal alternado para Painel de LED (Lista Bilateral + Transmissão + Pauta)."
                      )
                    }
                  >
                    Painel de LED (Estilo ALMG)
                  </Button>
                  {chamber?.slug && (
                    <a
                      href={`/painel/${chamber.slug}/principal?sessionId=${session.id}&token=${session.display_access_token}&layout=led`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Button type="button" size="sm" variant="ghost">
                        Prévia LED <ExternalLink className="h-3 w-3 ml-1" />
                      </Button>
                    </a>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 rounded-lg border border-line bg-paper p-3">
                <div className="lg:col-span-5 space-y-1.5">
                  <div className="font-semibold text-ink">
                    Cor da Presença na Lista ({councilors.length} vereadores)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(Object.values(LED_PRESENCE_THEMES) as Array<
                      (typeof LED_PRESENCE_THEMES)[PlenaryPresenceColorTheme]
                    >).map((theme) => {
                      const activeTheme =
                        normalizePanelConfig(session.panel_config).presence_color_theme === theme.key;
                      return (
                        <button
                          key={theme.key}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runSessionPatch(
                              { panelConfig: { presence_color_theme: theme.key } },
                              `Cor de presença do Painel LED alterada para: ${theme.label}.`
                            )
                          }
                          className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[11px] font-semibold cursor-pointer transition ${
                            activeTheme
                              ? "border-green bg-mint/40 text-ink"
                              : "border-line bg-card text-muted hover:text-ink"
                          }`}
                        >
                          <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${theme.presentDotClass}`} />
                          <span className="truncate">{theme.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                  <Select
                    label="Transmissão Ao Vivo (Quadro Topo)"
                    value={ledForm.broadcastSourceType}
                    onChange={(e) =>
                      setLedForm({
                        ...ledForm,
                        broadcastSourceType: e.target.value as PlenaryBroadcastSourceType,
                      })
                    }
                    options={[
                      { value: "none", label: "Brasão / Orador da Tribuna (Sem vídeo)" },
                      { value: "youtube", label: "YouTube Live / Vimeo (Link)" },
                      { value: "stream_url", label: "Stream Direto HTTPS (.mp4 / Webcam)" },
                      { value: "local_camera", label: "Câmera HDMI / Webcam Local do Telão" },
                    ]}
                  />
                  <Select
                    label="Bloco Inferior (Abaixo do Título)"
                    value={ledForm.bottomPanelMode}
                    onChange={(e) =>
                      setLedForm({
                        ...ledForm,
                        bottomPanelMode: e.target.value as PlenaryPanelBottomMode,
                      })
                    }
                    options={[
                      { value: "pauta", label: "Pauta da Sessão (Ordem do Dia)" },
                      { value: "oradores", label: "Inscritos & Cronômetro Tribuna" },
                      { value: "misto", label: "Misto (Pautas + Próximos Oradores)" },
                    ]}
                  />
                  {(ledForm.broadcastSourceType === "youtube" ||
                    ledForm.broadcastSourceType === "stream_url") && (
                    <Input
                      label="Link HTTPS da Transmissão"
                      placeholder="Ex.: https://www.youtube.com/live/..."
                      value={ledForm.broadcastUrl}
                      onChange={(e) => setLedForm({ ...ledForm, broadcastUrl: e.target.value })}
                    />
                  )}
                  <Input
                    label="Texto da Tarja (opcional)"
                    placeholder="Ex.: TRANSMISSÃO OFICIAL TV CÂMARA"
                    value={ledForm.tickerCustomText}
                    onChange={(e) => setLedForm({ ...ledForm, tickerCustomText: e.target.value })}
                  />
                  <div className="sm:col-span-2 flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void runSessionPatch(
                          {
                            panelConfig: {
                              broadcast_source_type: ledForm.broadcastSourceType,
                              broadcast_url:
                                ledForm.broadcastSourceType === "youtube" ||
                                ledForm.broadcastSourceType === "stream_url"
                                  ? ledForm.broadcastUrl.trim() || null
                                  : null,
                              ticker_custom_text: ledForm.tickerCustomText.trim() || null,
                              bottom_panel_mode: ledForm.bottomPanelMode,
                            },
                          },
                          "Configurações da transmissão e bloco inferior salvas nos Telões!"
                        )
                      }
                    >
                      <Video className="h-3.5 w-3.5 mr-1" /> Salvar Transmissão &amp; Pauta no Telão
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Sub-abas operacionais */}
        <div className="flex flex-wrap gap-2 border-b border-line pb-2">
          <Button
            size="sm"
            variant={activeTab === "pauta" ? "primary" : "ghost"}
            onClick={() => setActiveTab("pauta")}
          >
            <Gavel className="h-4 w-4 mr-1.5" /> Pauta, Quórum & Votação ({agendaItems.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === "tribuna" ? "primary" : "ghost"}
            onClick={() => setActiveTab("tribuna")}
          >
            <Mic className="h-4 w-4 mr-1.5" /> Tribuna & Cronômetro ({speakers.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === "eleicao" ? "primary" : "ghost"}
            onClick={() => setActiveTab("eleicao")}
          >
            <Crown className="h-4 w-4 mr-1.5" /> Posse & Eleição da Mesa
          </Button>
          <Button
            size="sm"
            variant={activeTab === "normas" ? "primary" : "ghost"}
            onClick={() => setActiveTab("normas")}
          >
            <BookOpen className="h-4 w-4 mr-1.5" /> Projetar LOM / RI nos Telões
          </Button>
        </div>

        {/* ABA 1: PAUTA, QUÓRUM & VOTAÇÃO */}
        {activeTab === "pauta" && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Quórum dos 15 Vereadores */}
            <Card className="xl:col-span-4">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#176B52]" />
                    Quórum ({presentCount} / {totalSeats})
                  </CardTitle>
                  <Badge variant={presentCount >= thresholds.absoluteMajority ? "green" : presentCount >= thresholds.oneThird ? "amber" : "red"}>
                    {presentCount >= thresholds.twoThirds
                      ? `Atinge 2/3 (${thresholds.twoThirds}+)`
                      : presentCount >= thresholds.absoluteMajority
                        ? `Deliberativo (${thresholds.absoluteMajority}+)`
                        : presentCount >= thresholds.oneThird
                          ? `Abertura 1/3 (${thresholds.oneThird}+)`
                          : "Sem Quórum"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="text-[11px] text-muted pb-1 border-b border-line">
                  Metas: 1/3 = {thresholds.oneThird} · Maioria Absoluta = {thresholds.absoluteMajority} · 2/3 = {thresholds.twoThirds}
                </div>
                {councilors.length === 0 ? (
                  <p className="text-muted">Nenhum vereador cadastrado na Legislatura ainda.</p>
                ) : (
                  councilors.map((c) => {
                    const att = attendanceMap.get(c.id);
                    const st = att?.status || "ausente";
                    return (
                      <div
                        key={c.id}
                        className="rounded-lg border border-line p-2 flex items-center justify-between gap-2 bg-surface-muted/30"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-ink truncate">
                            {c.seat_number ? `#${c.seat_number} · ` : ""}
                            {c.parliamentary_name}
                          </div>
                          <div className="text-[10px] text-muted">{c.party || "S/P"}</div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(["presente", "impedido", "ausente"] as PlenaryAttendanceStatus[]).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAttendanceToggle(c.id, opt)}
                              className={`px-2 py-1 rounded text-[10px] font-semibold border transition ${
                                st === opt
                                  ? opt === "presente"
                                    ? "bg-[#176B52] text-white border-[#176B52]"
                                    : opt === "impedido"
                                      ? "bg-[#7C3AED] text-white border-[#7C3AED]"
                                      : "bg-surface-muted text-ink border-line"
                                  : "border-line text-muted hover:text-ink"
                              }`}
                            >
                              {opt === "presente" ? "Pres" : opt === "impedido" ? "Imp" : "Aus"}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>

            {/* Ordem do Dia & Votação Ativa */}
            <div className="xl:col-span-8 space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-sm">Pauta da Sessão / Ordem do Dia</CardTitle>
                    <Button variant="primary" size="sm" onClick={() => setIsAddItemOpen(true)}>
                      <Plus className="h-4 w-4 mr-1" /> Adicionar Matéria / Emenda / Requerimento
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {agendaItems.length === 0 ? (
                    <div className="p-6 text-center rounded-lg border border-dashed border-line text-muted">
                      Adicione proposituras, emendas vinculadas ou requerimentos para abrir a Ordem do Dia.
                    </div>
                  ) : (
                    agendaItems.map((item) => {
                      const isFocused = activeItem?.id === item.id;
                      const isSecret = item.voting_mode === "secreta";
                      return (
                        <div
                          key={item.id}
                          className={`rounded-xl border p-3.5 space-y-2 ${
                            isFocused
                              ? "border-[#176B52] bg-[#176B52]/10"
                              : "border-line bg-surface-muted/30"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="neutral">#{item.order_index}</Badge>
                                <Badge variant="blue">{PLENARY_AGENDA_KIND_LABELS[item.item_kind]}</Badge>
                                <Badge variant="neutral">{formatDynamicQuorumLabel(item.quorum_rule, totalSeats)}</Badge>
                                <Badge variant={isSecret ? "red" : "neutral"}>
                                  {isSecret ? "Secreta" : item.voting_mode === "simbolica" ? "Simbólica" : "Nominal"}
                                </Badge>
                                <Badge variant="neutral">{item.turn_number}º Turno</Badge>
                                {item.voting_status === "voting_open" && (
                                  <Badge variant="amber">Votação Aberta</Badge>
                                )}
                                {item.voting_status === "awaiting_tiebreak" && (
                                  <Badge variant="amber">Aguardando Desempate (RI Art. 86)</Badge>
                                )}
                                {item.voting_status === "approved" && (
                                  <Badge variant="green">Aprovado</Badge>
                                )}
                                {item.voting_status === "rejected" && (
                                  <Badge variant="red">Rejeitado</Badge>
                                )}
                              </div>
                              <div className="text-sm font-bold text-ink">
                                {item.code_label} — {item.title}
                              </div>
                              <p className="text-muted">{item.summary}</p>
                              {item.result_notes && (
                                <p className="text-[11px] text-[#34D399] font-medium">{item.result_notes}</p>
                              )}
                            </div>

                            {item.voting_status === "pending" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => void deletePlenaryAgendaItemAction(item.id).then(loadBundle)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red" />
                              </Button>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/60">
                            <Button
                              size="sm"
                              variant={isFocused ? "primary" : "ghost"}
                              disabled={busy}
                              onClick={() =>
                                void runSessionPatch({
                                  activeAgendaItemId: item.id,
                                  displayMode: item.voting_status === "voting_open" ? "votacao" : "pauta",
                                })
                              }
                            >
                              {isFocused ? "Em Foco nos Telões" : "Focar nos Telões"}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => void handleVotingControl(item.id, "open_discussion")}
                            >
                              Discussão
                            </Button>
                            {item.voting_status !== "voting_open" && item.voting_status !== "approved" && item.voting_status !== "rejected" && (
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={busy}
                                onClick={() => void handleVotingControl(item.id, "open_voting")}
                              >
                                Abrir Votação
                              </Button>
                            )}
                            {(item.voting_status === "voting_open" || item.voting_status === "awaiting_tiebreak") && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void handleVotingControl(item.id, "close_voting")}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Encerrar e Apurar
                              </Button>
                            )}
                            {item.voting_mode === "simbolica" && item.symbolic_verification_count === 0 && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => void handleVotingControl(item.id, "symbolic_verify")}
                              >
                                Verificação Nominal (RI Art. 234)
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void handleVotingControl(item.id, "defer_vista")}
                            >
                              Vista (2d)
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>

              {/* Painel de Chamada Nominal / Estado da Urna para a Matéria em Votação */}
              {activeItem && (
                <Card>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <Vote className="h-4 w-4 text-[#176B52]" />
                        {activeItem.voting_mode === "secreta"
                          ? "Urna Secreta (Apenas Confirmação de Presença de Voto — RI Art. 231)"
                          : `Painel de Chamada — ${activeItem.code_label}`}
                      </CardTitle>
                      {activeItem.voting_mode !== "secreta" && (
                        <div className="flex items-center gap-2 text-xs font-bold">
                          <span className="text-[#34D399]">SIM: {activeItem.votes_yes}</span>
                          <span className="text-[#F87171]">NÃO: {activeItem.votes_no}</span>
                          <span className="text-[#FBBF24]">ABST: {activeItem.votes_abstain}</span>
                        </div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    {councilors.map((c) => {
                      const att = attendanceMap.get(c.id);
                      const isPresent = att?.status === "presente";
                      const vote = activeVotesByCouncilor.get(c.id);
                      const hasSecret = activeSecretReceiptIds.has(c.id);
                      const isPresidentRow = session.presiding_councilor_id === c.id;

                      return (
                        <div
                          key={c.id}
                          className="rounded-lg border border-line p-2.5 flex items-center justify-between gap-2 bg-surface-muted/30"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-ink truncate flex items-center gap-1">
                              {c.parliamentary_name}
                              {isPresidentRow && (
                                <Badge variant="amber">Presidente</Badge>
                              )}
                            </div>
                            <div className="text-[10px] text-muted">
                              {!isPresent
                                ? `Status: ${att?.status || "ausente"}`
                                : activeItem.voting_mode === "secreta"
                                  ? hasSecret
                                    ? "Voto depositado na urna 🔒"
                                    : "Aguardando terminal individual"
                                  : vote
                                    ? `Voto: ${vote.choice.toUpperCase()}`
                                    : isPresidentRow &&
                                        activeItem.quorum_rule === "maioria_simples" &&
                                        activeItem.voting_status === "voting_open"
                                      ? "Aguardando empate (RI Art. 86)"
                                      : "Aguardando voto"}
                            </div>
                          </div>

                          {activeItem.voting_mode === "secreta" ? (
                            <Badge variant={hasSecret ? "green" : "neutral"}>
                              {hasSecret ? "Registrado" : "Aguardando"}
                            </Badge>
                          ) : (
                            (activeItem.voting_status === "voting_open" ||
                              activeItem.voting_status === "awaiting_tiebreak") &&
                            isPresent && (
                              <div className="flex items-center gap-1 shrink-0">
                                {(["sim", "nao", "abstencao"] as PlenaryVoteChoice[]).map((ch) => (
                                  <button
                                    key={ch}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleBenchVote(c.id, ch)}
                                    className={`px-2 py-1 rounded text-[10px] font-bold border ${
                                      vote?.choice === ch
                                        ? ch === "sim"
                                          ? "bg-[#176B52] text-white border-[#176B52]"
                                          : ch === "nao"
                                            ? "bg-[#DC2626] text-white border-[#DC2626]"
                                            : "bg-[#D97706] text-white border-[#D97706]"
                                        : "border-line text-muted hover:text-ink"
                                    }`}
                                  >
                                    {ch === "sim" ? "SIM" : ch === "nao" ? "NÃO" : "ABST"}
                                  </button>
                                ))}
                              </div>
                            )
                          )}
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        )}

        {/* ABA 2: TRIBUNA & CRONÔMETRO AO VIVO */}
        {activeTab === "tribuna" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Clock className="h-4 w-4 text-[#176B52]" />
                  Cronômetro Oficial do Plenário
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-xl border border-line bg-[#0B1220] p-6 text-center space-y-2">
                  <div className="text-xs uppercase tracking-wider text-slate-400">
                    {session.timer_label}
                  </div>
                  <PlenaryCountdown
                    durationSeconds={session.timer_duration_seconds}
                    elapsedSeconds={session.timer_elapsed_seconds}
                    isRunning={session.timer_running}
                    startedAt={session.timer_started_at}
                    size="hero"
                  />
                </div>

                <div className="flex flex-wrap gap-2 justify-center">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void runSessionPatch({
                        timerRunning: !session.timer_running,
                        displayMode: "tribuna",
                      })
                    }
                  >
                    {session.timer_running ? (
                      <>
                        <Pause className="h-4 w-4 mr-1" /> Pausar
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 mr-1" /> Iniciar Cronômetro
                      </>
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void runSessionPatch({ timerReset: true })}
                  >
                    <RotateCcw className="h-4 w-4 mr-1" /> Zerar
                  </Button>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-line text-xs">
                  <div className="font-semibold text-ink">Tempos Regimentais Rápidos:</div>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.entries(PLENARY_SPEECH_PRESETS) as Array<[PlenarySpeechKind, { label: string; seconds: number; basis: string }]>).map(
                      ([k, p]) => (
                        <Button
                          key={k}
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            void runSessionPatch({
                              timerLabel: p.label,
                              timerDurationSeconds: p.seconds,
                              timerReset: true,
                              displayMode: "tribuna",
                            })
                          }
                        >
                          {p.label}
                        </Button>
                      )
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Mic className="h-4 w-4 text-[#176B52]" />
                  Inscrição de Oradores & Fila da Tribuna
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <form onSubmit={handleQueueSpeaker} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                  <Select
                    label="Vereador"
                    value={speakerForm.councilorId}
                    onChange={(e) => {
                      const cou = councilors.find((c) => c.id === e.target.value);
                      setSpeakerForm({
                        ...speakerForm,
                        councilorId: e.target.value,
                        speakerName: cou?.parliamentary_name || speakerForm.speakerName,
                      });
                    }}
                  >
                    <option value="">Outro / Convidado</option>
                    {councilors.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.parliamentary_name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    label="Nome em Tela *"
                    value={speakerForm.speakerName}
                    onChange={(e) => setSpeakerForm({ ...speakerForm, speakerName: e.target.value })}
                    required
                  />
                  <Select
                    label="Modalidade"
                    value={speakerForm.speechKind}
                    onChange={(e) =>
                      setSpeakerForm({ ...speakerForm, speechKind: e.target.value as PlenarySpeechKind })
                    }
                    options={Object.entries(PLENARY_SPEECH_PRESETS).map(([k, p]) => ({
                      value: k,
                      label: p.label,
                    }))}
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={busy}>
                    <Plus className="h-4 w-4 mr-1" /> Inscrever
                  </Button>
                </form>

                <div className="space-y-2">
                  {speakers.map((sp) => (
                    <div
                      key={sp.id}
                      className={`rounded-lg border p-3 flex items-center justify-between gap-2 ${
                        sp.status === "speaking"
                          ? "border-[#176B52] bg-[#176B52]/10"
                          : "border-line bg-surface-muted/30"
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-ink flex items-center gap-2">
                          <span>#{sp.order_index} · {sp.speaker_name}</span>
                          <Badge variant={sp.status === "speaking" ? "green" : "neutral"}>
                            {sp.status === "speaking"
                              ? "Na Tribuna"
                              : sp.status === "queued"
                                ? "Inscrito"
                                : sp.status === "completed"
                                  ? "Concluído"
                                  : "Cancelado"}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-muted">
                          {PLENARY_SPEECH_PRESETS[sp.speech_kind]?.label} ({Math.round(sp.allocated_seconds / 60)} min)
                        </div>
                      </div>
                      <div className="flex gap-1.5">
                        {sp.status === "queued" && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busy}
                            onClick={() =>
                              void managePlenarySpeakerAction(session.id, "start", { speakerId: sp.id }).then(
                                loadBundle
                              )
                            }
                          >
                            Conceder Palavra
                          </Button>
                        )}
                        {sp.status === "speaking" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void managePlenarySpeakerAction(session.id, "finish", { speakerId: sp.id }).then(
                                loadBundle
                              )
                            }
                          >
                            Encerrar Fala
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ABA 3: ELEIÇÃO DA MESA DIRETORA & POSSE */}
        {activeTab === "eleicao" && (
          <MesaElectionPanel
            session={session}
            chamberName={chamber?.name || "Câmara Municipal"}
            governanceConfig={governanceConfig}
            councilors={councilors}
            agendaItems={agendaItems}
            candidates={mesaCandidates}
            mesaTerms={mesaTerms}
            onRefresh={loadBundle}
          />
        )}

        {/* ABA 4: PROJETAR LOM / REGIMENTO NOS TELÕES */}
        {activeTab === "normas" && (
          <MesaNormProjector
            projectedNode={projectedNormNode}
            onProjectNode={async (nodeId) => {
              await runSessionPatch(
                {
                  projectedNormNodeId: nodeId,
                  displayMode: nodeId ? "norma" : "pauta",
                },
                nodeId ? "Dispositivo projetado nos Telões (RI Art. 152)." : "Projeção de norma limpa."
              );
            }}
          />
        )}
      </div>

      {/* Modal Adicionar Matéria / Emenda / Requerimento */}
      <Modal
        isOpen={isAddItemOpen}
        onClose={() => setIsAddItemOpen(false)}
        title="Adicionar Matéria, Emenda ou Requerimento à Pauta"
        description="Emendas vinculadas a um projeto principal são votadas antes da proposição (RI Art. 224 § 2º) e aparecem lado a lado no Telão de Suporte."
      >
        <form onSubmit={handleCreateAgendaItem} className="space-y-3 text-xs">
          {availableItems.length > 0 && (
            <Select
              label="Importar de Propositura Existente (Opcional)"
              value={selectedExistingId}
              onChange={(e) => handleSelectExistingProposal(e.target.value)}
            >
              <option value="">Preenchimento manual...</option>
              {availableItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.number}/{it.year} — {it.title}
                </option>
              ))}
            </Select>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Select
              label="Natureza *"
              value={agendaForm.itemKind}
              onChange={(e) =>
                setAgendaForm({ ...agendaForm, itemKind: e.target.value as PlenaryAgendaItemKind })
              }
              options={Object.entries(PLENARY_AGENDA_KIND_LABELS).map(([k, v]) => ({
                value: k,
                label: v,
              }))}
            />
            <Input
              label="Código / Número *"
              placeholder="Ex.: PL 050/2025"
              value={agendaForm.codeLabel}
              onChange={(e) => setAgendaForm({ ...agendaForm, codeLabel: e.target.value })}
              required
            />
            <Select
              label="Turno *"
              value={agendaForm.turnNumber}
              onChange={(e) =>
                setAgendaForm({ ...agendaForm, turnNumber: e.target.value as "1" | "2" })
              }
              options={[
                { value: "1", label: "1º Turno" },
                { value: "2", label: "2º Turno" },
              ]}
            />
          </div>

          {(agendaForm.itemKind === "emenda" ||
            agendaForm.itemKind === "substitutivo" ||
            agendaForm.itemKind === "requerimento_incidental") &&
            agendaItems.length > 0 && (
              <Select
                label="Vincular à Matéria Principal (Lado a Lado no Telão Suporte)"
                value={agendaForm.parentAgendaItemId}
                onChange={(e) =>
                  setAgendaForm({ ...agendaForm, parentAgendaItemId: e.target.value })
                }
              >
                <option value="">Sem vínculo direto...</option>
                {agendaItems.map((pa) => (
                  <option key={pa.id} value={pa.id}>
                    {pa.code_label} — {pa.title}
                  </option>
                ))}
              </Select>
            )}

          <Input
            label="Título / Ementa *"
            value={agendaForm.title}
            onChange={(e) => setAgendaForm({ ...agendaForm, title: e.target.value })}
            required
          />

          <Textarea
            label="Resumo Executivo / Observações (exibido nos Telões)"
            rows={2}
            value={agendaForm.summary}
            onChange={(e) => setAgendaForm({ ...agendaForm, summary: e.target.value })}
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Select
              label="Autor (Vereador) — RI Art. 85"
              value={agendaForm.authorCouncilorId}
              onChange={(e) => {
                const cou = councilors.find((c) => c.id === e.target.value);
                setAgendaForm({
                  ...agendaForm,
                  authorCouncilorId: e.target.value,
                  authorName: cou?.parliamentary_name || agendaForm.authorName,
                });
              }}
            >
              <option value="">Executivo / Mesa / Comissão</option>
              {councilors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parliamentary_name}
                </option>
              ))}
            </Select>
            <Input
              label="Nome do Autor"
              placeholder="Ex.: Vereador Bill / Prefeito"
              value={agendaForm.authorName}
              onChange={(e) => setAgendaForm({ ...agendaForm, authorName: e.target.value })}
            />
            <Select
              label="Quórum Regimental *"
              value={agendaForm.quorumRule}
              onChange={(e) => setAgendaForm({ ...agendaForm, quorumRule: e.target.value as QuorumRule })}
              options={[
                { value: "maioria_simples", label: formatDynamicQuorumLabel("maioria_simples", totalSeats) },
                { value: "maioria_absoluta", label: formatDynamicQuorumLabel("maioria_absoluta", totalSeats) },
                { value: "dois_tercos", label: formatDynamicQuorumLabel("dois_tercos", totalSeats) },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Select
              label="Processo de Votação *"
              value={agendaForm.votingMode}
              onChange={(e) =>
                setAgendaForm({ ...agendaForm, votingMode: e.target.value as PlenaryVotingMode })
              }
              options={[
                { value: "nominal", label: "Nominal / Eletrônica" },
                { value: "simbolica", label: "Simbólica (Verificável 1x)" },
                { value: "secreta", label: "Escrutínio Secreto (RI Art. 231)" },
              ]}
            />
            <Select
              label="Parecer CLJR"
              value={agendaForm.cljrOpinion}
              onChange={(e) => setAgendaForm({ ...agendaForm, cljrOpinion: e.target.value })}
              options={[
                { value: "favoravel", label: "Favorável" },
                { value: "com_emendas", label: "Com Emendas" },
                { value: "contrario", label: "Contrário" },
                { value: "pendente", label: "Pendente" },
              ]}
            />
            <Select
              label="Parecer Finanças"
              value={agendaForm.financeOpinion}
              onChange={(e) => setAgendaForm({ ...agendaForm, financeOpinion: e.target.value })}
              options={[
                { value: "favoravel", label: "Favorável" },
                { value: "com_emendas", label: "Com Emendas" },
                { value: "contrario", label: "Contrário" },
                { value: "pendente", label: "Pendente / N.A." },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Textarea
              label="Texto Original (comparação no Telão Suporte)"
              rows={3}
              value={agendaForm.originalText}
              onChange={(e) => setAgendaForm({ ...agendaForm, originalText: e.target.value })}
            />
            <Textarea
              label="Redação Proposta / Emenda"
              rows={3}
              value={agendaForm.proposedText}
              onChange={(e) => setAgendaForm({ ...agendaForm, proposedText: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsAddItemOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              <AlertTriangle className="hidden" />
              {busy ? "Salvando..." : "Inserir na Ordem do Dia"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
