"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ClientShell } from "../../../../../components/client-shell";
import { useOrganization } from "../../../../../lib/tenant/context";
import { createClient } from "../../../../../lib/supabase/client";
import {
  emitPlenaryLocalSync,
  subscribePlenaryLocalSync,
} from "../../../../../lib/legislative/plenary-broadcast";
import {
  addPlenaryAgendaItemAction,
  castPlenaryVoteAction,
  controlPlenaryVotingAction,
  deletePlenaryAgendaItemAction,
  deletePlenaryDisplayPresetAction,
  deletePlenarySpeakerAction,
  editPlenaryAgendaItemAction,
  editPlenarySessionAction,
  editPlenarySpeakerAction,
  getCurrentNetworkIpAction,
  getPlenarySessionBundleAction,
  listPlenarySessionsAction,
  managePlenarySpeakerAction,
  markPlenaryAttendanceAction,
  rectifyAgendaVotingResultAction,
  reorderPlenaryAgendaItemsAction,
  savePlenaryDisplayPresetAction,
  togglePlenaryRollCallAction,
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
import { SessionMemoryTab } from "../../../../../components/plenary/session-memory-tab";
import type {
  ChamberCouncilor,
  ChamberCouncilorPresence,
  ChamberGovernanceConfig,
  ChamberLegislature,
  ChamberMesaTerm,
  LegislativeHistoryEvent,
  NormNode,
  PlenaryAgendaItem,
  PlenaryAgendaItemKind,
  PlenaryAttendance,
  PlenaryAttendanceStatus,
  PlenaryBroadcastSourceType,
  PlenaryDiscussionNote,
  PlenaryDisplayMode,
  PlenaryDisplayPreset,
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
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Clock,
  Crown,
  Edit3,
  Eraser,
  ExternalLink,
  FileCheck2,
  Gavel,
  History,
  Lock,
  MessageSquarePlus,
  Mic,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Tv2,
  Video,
  Users,
  Vote,
  XCircle,
} from "lucide-react";

type MesaTab = "pauta" | "memoria" | "tribuna" | "eleicao" | "normas";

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
  const [discussionNotes, setDiscussionNotes] = useState<PlenaryDiscussionNote[]>([]);
  const [displayPresets, setDisplayPresets] = useState<PlenaryDisplayPreset[]>([]);
  const [onlinePresences, setOnlinePresences] = useState<ChamberCouncilorPresence[]>([]);
  const [realtimeOnlineIds, setRealtimeOnlineIds] = useState<Set<string>>(() => new Set());
  const [presenceTick, setPresenceTick] = useState(0);
  const [historyEvents, setHistoryEvents] = useState<LegislativeHistoryEvent[]>([]);
  const [availableItems, setAvailableItems] = useState<AvailableLegislativeOption[]>([]);
  const [initialAgendaIdForMemory, setInitialAgendaIdForMemory] = useState<string | null>(null);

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

  const [editingAgendaItem, setEditingAgendaItem] = useState<PlenaryAgendaItem | null>(null);
  const [editAgendaForm, setEditAgendaForm] = useState({
    itemKind: "propositura" as PlenaryAgendaItemKind,
    codeLabel: "",
    title: "",
    summary: "",
    authorName: "",
    quorumRule: "maioria_simples" as QuorumRule,
    votingMode: "nominal" as PlenaryVotingMode,
    turnNumber: "1" as "1" | "2",
    originalText: "",
    proposedText: "",
    discussionSummary: "",
    approvedAmendmentsSummary: "",
    deliberationOutcomeText: "",
  });
  const [deleteAgendaTarget, setDeleteAgendaTarget] = useState<PlenaryAgendaItem | null>(null);
  const [deleteAgendaReason, setDeleteAgendaReason] = useState("");
  const [rectifyTarget, setRectifyTarget] = useState<PlenaryAgendaItem | null>(null);
  const [rectifyReason, setRectifyReason] = useState("");

  const [speakerForm, setSpeakerForm] = useState({
    councilorId: "",
    speakerName: "",
    speechKind: "grande_expediente" as PlenarySpeechKind,
    allocatedMinutes: "10",
    topic: "",
  });
  const [editingSpeaker, setEditingSpeaker] = useState<PlenarySpeaker | null>(null);
  const [editSpeakerForm, setEditSpeakerForm] = useState({
    speakerName: "",
    speechKind: "grande_expediente" as PlenarySpeechKind,
    allocatedMinutes: "10",
    topic: "",
    speechSummary: "",
    highlights: "",
  });
  const [deleteSpeakerTarget, setDeleteSpeakerTarget] = useState<PlenarySpeaker | null>(null);
  const [deleteSpeakerReason, setDeleteSpeakerReason] = useState("");

  const [ledForm, setLedForm] = useState({
    broadcastSourceType: "none" as PlenaryBroadcastSourceType,
    broadcastUrl: "",
    tickerCustomText: "",
    bottomPanelMode: "pauta" as PlenaryPanelBottomMode,
    showPartyColumn: true,
  });
  const ledFormDirtyRef = useRef(false);
  const initialTabAppliedRef = useRef(false);
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [isPresetModalOpen, setIsPresetModalOpen] = useState(false);
  const [presetForm, setPresetForm] = useState({
    id: "",
    name: "",
    description: "",
    isDefault: false,
    panelLayout: "led_almg" as PlenaryPanelLayout,
    panelConfig: {} as Record<string, unknown>,
  });

  const [isEditSessionOpen, setIsEditSessionOpen] = useState(false);
  const [editSessionForm, setEditSessionForm] = useState({
    title: "",
    scheduledFor: "",
    notes: "",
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
    if (!ledFormDirtyRef.current) {
      setLedForm({
        broadcastSourceType: normPanel.broadcast_source_type,
        broadcastUrl: normPanel.broadcast_url || "",
        tickerCustomText: normPanel.ticker_custom_text || "",
        bottomPanelMode: normPanel.bottom_panel_mode,
        showPartyColumn: normPanel.show_party_column,
      });
    }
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
    setDiscussionNotes(res.discussionNotes ?? []);
    setDisplayPresets(res.displayPresets ?? []);
    setOnlinePresences(res.onlinePresences ?? []);
    setHistoryEvents(res.historyEvents ?? []);
    if (!initialTabAppliedRef.current) {
      initialTabAppliedRef.current = true;
      if (res.session.session_type === "eleicao_mesa" || res.session.session_type === "preparatoria_posse") {
        setActiveTab("eleicao");
      }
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
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_discussion_notes", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_mesa_candidates", filter: `session_id=eq.${sessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_display_presets" },
        () => void loadBundle()
      )
      .subscribe();

    const unsubLocal = subscribePlenaryLocalSync({ sessionId }, () => {
      void loadBundle();
    });

    return () => {
      unsubLocal();
      void supabase.removeChannel(channel);
    };
  }, [sessionId, loadBundle]);

  // Presença online no portal dos vereadores (exibida exclusivamente na Mesa/Controle)
  useEffect(() => {
    const chamberId = chamber?.id;
    if (!chamberId) return;
    const supabase = createClient();
    const syncPresenceIds = (ch: ReturnType<typeof supabase.channel>) => {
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

    const presenceChannel = supabase.channel(`chamber-online:${chamberId}`);
    if (presenceChannel.state === "joined" || presenceChannel.state === "joining") {
      syncPresenceIds(presenceChannel);
    } else {
      presenceChannel
        .on("presence", { event: "sync" }, () => syncPresenceIds(presenceChannel))
        .on("presence", { event: "join" }, () => syncPresenceIds(presenceChannel))
        .on("presence", { event: "leave" }, () => syncPresenceIds(presenceChannel))
        .subscribe();
    }

    const dbPresenceChannel = supabase
      .channel(`chamber-presence-db:${chamberId}:mesa`)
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

    const tickTimer = setInterval(() => {
      syncPresenceIds(presenceChannel);
      setPresenceTick((t) => t + 1);
    }, 5000);
    return () => {
      clearInterval(tickTimer);
      void supabase.removeChannel(dbPresenceChannel);
    };
  }, [chamber?.id]);

  const onlinePresenceByCouncilor = useMemo(() => {
    void presenceTick;
    const now = Date.now();
    const map = new Map<string, { online: boolean; surface?: string | null; device?: string | null }>();
    for (const p of onlinePresences) {
      const fresh = now - new Date(p.last_seen_at).getTime() <= 120_000;
      if (fresh || realtimeOnlineIds.has(p.councilor_id)) {
        map.set(p.councilor_id, {
          online: true,
          surface: p.active_surface,
          device: p.device_label,
        });
      }
    }
    for (const cid of realtimeOnlineIds) {
      if (!map.has(cid)) {
        map.set(cid, { online: true, surface: "/dashboard", device: "Portal" });
      }
    }
    return map;
  }, [onlinePresences, realtimeOnlineIds, presenceTick]);

  const onlineCouncilorsCount = useMemo(
    () => councilors.filter((c) => onlinePresenceByCouncilor.has(c.id)).length,
    [councilors, onlinePresenceByCouncilor]
  );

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
    () =>
      session?.active_agenda_item_id
        ? agendaItems.find((a) => a.id === session.active_agenda_item_id) ?? null
        : null,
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
      emitPlenaryLocalSync(session.id, "session_patch", session.chamber_organization_id);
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
      else emitPlenaryLocalSync(session.id, "attendance_toggle", session.chamber_organization_id);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRollCall = async (openRollCall: boolean) => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const res = await togglePlenaryRollCallAction(session.id, openRollCall);
      if (!res.success) {
        setError(res.error || "Erro ao controlar chamada de quórum.");
        return;
      }
      setFeedback(
        openRollCall
          ? "Chamada de Quórum aberta! Os vereadores conectados já visualizam o pedido de validação no acesso deles."
          : "Chamada de Quórum encerrada pela Mesa Diretora."
      );
      emitPlenaryLocalSync(session.id, "roll_call_toggled", session.chamber_organization_id);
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
      const mins = Math.max(1, Math.min(60, Number(speakerForm.allocatedMinutes) || 10));
      const res = await managePlenarySpeakerAction(session.id, "queue", {
        councilorId: speakerForm.councilorId || undefined,
        speakerName: speakerForm.speakerName || cou?.parliamentary_name || "",
        speechKind: speakerForm.speechKind,
        allocatedSeconds: mins * 60,
        topic: speakerForm.topic,
      });
      if (!res.success) {
        setError(res.error || "Erro ao inscrever orador.");
        return;
      }
      setSpeakerForm({
        councilorId: "",
        speakerName: "",
        speechKind: "grande_expediente",
        allocatedMinutes: "10",
        topic: "",
      });
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenEditSession = () => {
    if (!session) return;
    const dt = new Date(session.scheduled_for);
    const localIso = Number.isNaN(dt.getTime())
      ? new Date().toISOString().slice(0, 16)
      : new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setEditSessionForm({
      title: session.title,
      scheduledFor: localIso,
      notes: session.notes || "",
    });
    setIsEditSessionOpen(true);
  };

  const handleSaveEditSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const res = await editPlenarySessionAction(session.id, {
        title: editSessionForm.title,
        scheduledFor: new Date(editSessionForm.scheduledFor).toISOString(),
        notes: editSessionForm.notes,
      });
      if (!res.success) {
        setError(res.error || "Erro ao atualizar sessão.");
        return;
      }
      setIsEditSessionOpen(false);
      setFeedback("Dados da sessão atualizados!");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenEditAgenda = (it: PlenaryAgendaItem) => {
    setEditingAgendaItem(it);
    setEditAgendaForm({
      itemKind: it.item_kind,
      codeLabel: it.code_label,
      title: it.title,
      summary: it.summary,
      authorName: it.author_name || "",
      quorumRule: it.quorum_rule,
      votingMode: it.voting_mode,
      turnNumber: it.turn_number === 2 ? "2" : "1",
      originalText: it.original_text || "",
      proposedText: it.proposed_text || "",
      discussionSummary: it.discussion_summary || "",
      approvedAmendmentsSummary: it.approved_amendments_summary || "",
      deliberationOutcomeText: it.deliberation_outcome_text || "",
    });
  };

  const handleSaveEditAgenda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgendaItem) return;
    setBusy(true);
    setError(null);
    try {
      const res = await editPlenaryAgendaItemAction(editingAgendaItem.id, {
        itemKind: editAgendaForm.itemKind,
        codeLabel: editAgendaForm.codeLabel,
        title: editAgendaForm.title,
        summary: editAgendaForm.summary,
        authorName: editAgendaForm.authorName,
        quorumRule: editAgendaForm.quorumRule,
        votingMode: editAgendaForm.votingMode,
        turnNumber: editAgendaForm.turnNumber === "2" ? 2 : 1,
        originalText: editAgendaForm.originalText,
        proposedText: editAgendaForm.proposedText,
        discussionSummary: editAgendaForm.discussionSummary,
        approvedAmendmentsSummary: editAgendaForm.approvedAmendmentsSummary,
        deliberationOutcomeText: editAgendaForm.deliberationOutcomeText,
      });
      if (!res.success) {
        setError(res.error || "Erro ao editar matéria.");
        return;
      }
      setEditingAgendaItem(null);
      setFeedback(`Matéria ${editAgendaForm.codeLabel} atualizada com trilha de auditoria!`);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleMoveAgenda = async (index: number, direction: -1 | 1) => {
    if (!session) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= agendaItems.length) return;
    const reordered = [...agendaItems];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(targetIdx, 0, moved);
    setBusy(true);
    setError(null);
    try {
      const res = await reorderPlenaryAgendaItemsAction(
        session.id,
        reordered.map((x) => x.id)
      );
      if (!res.success) {
        setError(res.error || "Erro ao reordenar pauta.");
        return;
      }
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteAgenda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteAgendaTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await deletePlenaryAgendaItemAction(deleteAgendaTarget.id, deleteAgendaReason);
      if (!res.success) {
        setError(res.error || "Não foi possível remover a matéria da pauta.");
        return;
      }
      setDeleteAgendaTarget(null);
      setDeleteAgendaReason("");
      setFeedback("Matéria removida para Lixeira/Histórico com preservação de auditoria.");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRectify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rectifyTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await rectifyAgendaVotingResultAction(rectifyTarget.id, rectifyReason);
      if (!res.success) {
        setError(res.error || "Erro ao retificar votação.");
        return;
      }
      setRectifyTarget(null);
      setRectifyReason("");
      setFeedback("Deliberação reaberta formalmente para nova votação e decisão retificada registrada no histórico!");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditSpeaker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSpeaker) return;
    setBusy(true);
    setError(null);
    try {
      const mins = Math.max(1, Math.min(60, Number(editSpeakerForm.allocatedMinutes) || 10));
      const res = await editPlenarySpeakerAction(editingSpeaker.id, {
        speakerName: editSpeakerForm.speakerName,
        speechKind: editSpeakerForm.speechKind,
        allocatedSeconds: mins * 60,
        topic: editSpeakerForm.topic,
        speechSummary: editSpeakerForm.speechSummary,
        highlights: editSpeakerForm.highlights,
      });
      if (!res.success) {
        setError(res.error || "Erro ao salvar edição da tribuna.");
        return;
      }
      setEditingSpeaker(null);
      setFeedback(`Registro de ${editSpeakerForm.speakerName} atualizado na Tribuna!`);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteSpeaker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteSpeakerTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await deletePlenarySpeakerAction(deleteSpeakerTarget.id, deleteSpeakerReason);
      if (!res.success) {
        setError(res.error || "Erro ao remover inscrição da Tribuna.");
        return;
      }
      setDeleteSpeakerTarget(null);
      setDeleteSpeakerReason("");
      setFeedback("Inscrição removida da Tribuna.");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDisplayPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const isEditingExisting = Boolean(presetForm.id);
      const res = await savePlenaryDisplayPresetAction(session.id, {
        id: presetForm.id || undefined,
        name: presetForm.name,
        description: presetForm.description,
        panelLayout: isEditingExisting
          ? presetForm.panelLayout
          : session.panel_layout === "led_almg"
            ? "led_almg"
            : "classico",
        panelConfig: isEditingExisting
          ? normalizePanelConfig(presetForm.panelConfig as Record<string, unknown>)
          : {
              ...normalizePanelConfig(session.panel_config),
              broadcast_source_type: ledForm.broadcastSourceType,
              broadcast_url:
                ledForm.broadcastSourceType === "youtube" || ledForm.broadcastSourceType === "stream_url"
                  ? ledForm.broadcastUrl.trim() || null
                  : null,
              ticker_custom_text: ledForm.tickerCustomText.trim() || null,
              bottom_panel_mode: ledForm.bottomPanelMode,
              show_party_column: ledForm.showPartyColumn,
            },
        isDefault: presetForm.isDefault,
      });
      if (!res.success) {
        setError(res.error || "Erro ao salvar preset do telão.");
        return;
      }
      setIsPresetModalOpen(false);
      setFeedback(`Preset "${presetForm.name}" salvo para reutilização em futuras sessões!`);
      emitPlenaryLocalSync(session.id, "preset_saved", session.chamber_organization_id);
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
          <Button type="button" variant="ghost" size="sm" onClick={handleOpenEditSession}>
            <Edit3 className="h-4 w-4 mr-1" /> Editar Sessão
          </Button>
          <Link href={`/legislativo/historico?sessionId=${session.id}`}>
            <Button variant="ghost" size="sm">
              <History className="h-4 w-4 mr-1" /> Histórico
            </Button>
          </Link>
          <a
            href={`/api/legislative/sessions/${session.id}/report?format=pdf&regenerate=1`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="ghost" size="sm">
              <FileCheck2 className="h-4 w-4 mr-1" /> Relatório PDF
            </Button>
          </a>
          {chamberSlug ? (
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
          ) : (
            <Button variant="secondary" size="sm" disabled>
              <Tv2 className="h-4 w-4 mr-1" /> Telão Principal
            </Button>
          )}
          {chamberSlug ? (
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
          ) : (
            <Button variant="secondary" size="sm" disabled>
              <Monitor className="h-4 w-4 mr-1" /> Telão Suporte
            </Button>
          )}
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
              onChange={(e) => {
                const mode = e.target.value as PlenaryDisplayMode;
                void runSessionPatch(
                  mode === "secreta"
                    ? { displayMode: mode, isSecretSession: true }
                    : { displayMode: mode }
                );
              }}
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
              {session.active_agenda_item_id && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void runSessionPatch(
                      { activeAgendaItemId: null, projectedNormNodeId: null, displayMode: "pauta" },
                      "Foco da matéria removido dos Telões e do Terminal."
                    )
                  }
                >
                  <Eraser className="h-3.5 w-3.5 mr-1" /> Limpar Foco
                </Button>
              )}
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
                  variant={session.election_config?.roll_call_open ? "danger" : "primary"}
                  disabled={busy || session.status === "closed" || session.status === "cancelled"}
                  onClick={() => void handleToggleRollCall(!session.election_config?.roll_call_open)}
                >
                  {session.election_config?.roll_call_open
                    ? "Fechar Chamada de Quórum"
                    : "Abrir Chamada de Quórum"}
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
                        : "Modo Remoto/Híbrido ativado: vereadores validam em 1 clique no portal sem PIN."
                    )
                  }
                >
                  {session.require_live_pin_to_vote !== false
                    ? "Presença/Voto: Exige PIN Ao Vivo"
                    : "Modo Remoto: Validação 1-Clique"}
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
                    <div className="flex flex-wrap items-center gap-1">
                      <a
                        href={`/painel/${chamber.slug}/principal?sessionId=${session.id}&token=${session.display_access_token}&layout=classic`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Button type="button" size="sm" variant="ghost">
                          Prévia Clássico <ExternalLink className="h-3 w-3 ml-1" />
                        </Button>
                      </a>
                      <a
                        href={`/painel/${chamber.slug}/principal?sessionId=${session.id}&token=${session.display_access_token}&layout=led`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Button type="button" size="sm" variant="ghost">
                          Prévia LED <ExternalLink className="h-3 w-3 ml-1" />
                        </Button>
                      </a>
                      <a
                        href={`/painel/${chamber.slug}/suporte?sessionId=${session.id}&token=${session.display_access_token}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Button type="button" size="sm" variant="ghost">
                          Suporte <ExternalLink className="h-3 w-3 ml-1" />
                        </Button>
                      </a>
                    </div>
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
                    onChange={(e) => {
                      ledFormDirtyRef.current = true;
                      setLedForm({
                        ...ledForm,
                        broadcastSourceType: e.target.value as PlenaryBroadcastSourceType,
                      });
                    }}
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
                    onChange={(e) => {
                      ledFormDirtyRef.current = true;
                      setLedForm({
                        ...ledForm,
                        bottomPanelMode: e.target.value as PlenaryPanelBottomMode,
                      });
                    }}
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
                      onChange={(e) => {
                        ledFormDirtyRef.current = true;
                        setLedForm({ ...ledForm, broadcastUrl: e.target.value });
                      }}
                    />
                  )}
                  <Input
                    label="Texto da Tarja (opcional)"
                    placeholder="Ex.: TRANSMISSÃO OFICIAL TV CÂMARA"
                    value={ledForm.tickerCustomText}
                    onChange={(e) => {
                      ledFormDirtyRef.current = true;
                      setLedForm({ ...ledForm, tickerCustomText: e.target.value });
                    }}
                  />
                  <label className="sm:col-span-2 flex items-center gap-2 text-xs text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ledForm.showPartyColumn}
                      onChange={(e) => {
                        ledFormDirtyRef.current = true;
                        setLedForm({ ...ledForm, showPartyColumn: e.target.checked });
                      }}
                      className="accent-[#176B52]"
                    />
                    <span>Exibir sigla do partido na lista lateral do Painel LED</span>
                  </label>
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          ledFormDirtyRef.current = false;
                          setLedForm({
                            broadcastSourceType: "none",
                            broadcastUrl: "",
                            tickerCustomText: "",
                            bottomPanelMode: "pauta",
                            showPartyColumn: true,
                          });
                          void runSessionPatch(
                            {
                              activeAgendaItemId: null,
                              projectedNormNodeId: null,
                              displayMode: "pauta",
                              replacePanelConfig: true,
                              panelConfig: {
                                presence_color_theme: "almg_cyan",
                                broadcast_source_type: "none",
                                broadcast_url: null,
                                ticker_custom_text: null,
                                bottom_panel_mode: "pauta",
                                show_party_column: true,
                              },
                            },
                            "Painel LED e foco dos Telões resetados para o padrão oficial!"
                          );
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" /> Resetar LED
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setPresetForm({
                            id: "",
                            name: "",
                            description: "",
                            isDefault: false,
                            panelLayout: session.panel_layout === "led_almg" ? "led_almg" : "classico",
                            panelConfig: {},
                          });
                          setIsPresetModalOpen(true);
                        }}
                      >
                        <Save className="h-3.5 w-3.5 mr-1" /> Salvar Preset
                      </Button>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        ledFormDirtyRef.current = false;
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
                              show_party_column: ledForm.showPartyColumn,
                            },
                          },
                          "Configurações da transmissão e bloco inferior salvas nos Telões!"
                        );
                      }}
                    >
                      <Video className="h-3.5 w-3.5 mr-1" /> Salvar Transmissão &amp; Pauta no Telão
                    </Button>
                  </div>
                </div>
              </div>

              {displayPresets.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted/40 p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">Presets Salvos do Telão:</span>
                    <div className="w-full sm:w-56">
                      <Select
                        value={selectedPresetId}
                        onChange={(e) => setSelectedPresetId(e.target.value)}
                      >
                        <option value="">Selecionar preset...</option>
                        {displayPresets.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} {p.is_default ? "(Padrão)" : ""}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy || !selectedPresetId}
                      onClick={() => {
                        const preset = displayPresets.find((p) => p.id === selectedPresetId);
                        if (!preset) return;
                        ledFormDirtyRef.current = false;
                        void runSessionPatch(
                          {
                            panelLayout: preset.panel_layout,
                            panelConfig: preset.panel_config,
                            replacePanelConfig: true,
                          },
                          `Preset "${preset.name}" aplicado aos Telões ao vivo!`
                        );
                      }}
                    >
                      Aplicar Preset
                    </Button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {selectedPresetId && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            const preset = displayPresets.find((p) => p.id === selectedPresetId);
                            if (!preset) return;
                            setPresetForm({
                              id: preset.id,
                              name: preset.name,
                              description: preset.description || "",
                              isDefault: preset.is_default,
                              panelLayout: preset.panel_layout === "led_almg" ? "led_almg" : "classico",
                              panelConfig: (preset.panel_config as Record<string, unknown>) || {},
                            });
                            setIsPresetModalOpen(true);
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5 mr-1" /> Editar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={async () => {
                            if (!selectedPresetId) return;
                            setBusy(true);
                            try {
                              const r = await deletePlenaryDisplayPresetAction(session.id, selectedPresetId);
                              if (!r.success) setError(r.error || "Erro ao excluir preset.");
                              else {
                                setSelectedPresetId("");
                                setFeedback("Preset de Telão removido.");
                                await loadBundle();
                              }
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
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
            variant={activeTab === "memoria" ? "primary" : "ghost"}
            onClick={() => setActiveTab("memoria")}
          >
            <FileCheck2 className="h-4 w-4 mr-1.5" /> Memória, Discussões &amp; Histórico ({discussionNotes.length})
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
                <div className="text-[11px] text-muted pb-1 border-b border-line flex flex-wrap items-center justify-between gap-1">
                  <span>Metas: 1/3 = {thresholds.oneThird} · M. Abs. = {thresholds.absoluteMajority} · 2/3 = {thresholds.twoThirds}</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    Online no sistema: {onlineCouncilorsCount}/{councilors.length}
                  </span>
                </div>
                {councilors.length === 0 ? (
                  <p className="text-muted">Nenhum vereador cadastrado na Legislatura ainda.</p>
                ) : (
                  councilors.map((c) => {
                    const att = attendanceMap.get(c.id);
                    const st = att?.status || "ausente";
                    const onlineMeta = onlinePresenceByCouncilor.get(c.id);
                    return (
                      <div
                        key={c.id}
                        className="rounded-lg border border-line p-2 flex items-center justify-between gap-2 bg-surface-muted/30"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-ink truncate flex items-center gap-1.5">
                            <span className="truncate">
                              {c.seat_number ? `#${c.seat_number} · ` : ""}
                              {c.parliamentary_name}
                            </span>
                            {onlineMeta?.online && (
                              <span
                                className="inline-flex items-center gap-1 shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-700"
                                title={`Online no sistema (${onlineMeta.surface || "portal"}${onlineMeta.device ? ` · ${onlineMeta.device}` : ""})`}
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                Online
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-muted">{c.party || "S/P"}</div>
                          {st === "presente" && att && (
                            <div
                              className="text-[9px] text-emerald-700/85 truncate"
                              title={att.verified_ip ? `IP: ${att.verified_ip}` : undefined}
                            >
                              {att.checked_in_via === "mesa"
                                ? "Mesa"
                                : att.checked_in_via === "portal"
                                  ? "Portal 1-Clique"
                                  : "PIN Ao Vivo"}
                              {att.verified_device_label ? ` · ${att.verified_device_label}` : ""}
                              {att.checked_in_at
                                ? ` · ${new Date(att.checked_in_at).toLocaleTimeString("pt-BR", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}`
                                : ""}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(["presente", "licenciado", "impedido", "ausente"] as PlenaryAttendanceStatus[]).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAttendanceToggle(c.id, opt)}
                              className={`px-1.5 py-1 rounded text-[10px] font-semibold border transition ${
                                st === opt
                                  ? opt === "presente"
                                    ? "bg-[#176B52] text-white border-[#176B52]"
                                    : opt === "licenciado"
                                      ? "bg-amber-600 text-white border-amber-600"
                                      : opt === "impedido"
                                        ? "bg-[#7C3AED] text-white border-[#7C3AED]"
                                        : "bg-surface-muted text-ink border-line"
                                  : "border-line text-muted hover:text-ink"
                              }`}
                            >
                              {opt === "presente"
                                ? "Pres"
                                : opt === "licenciado"
                                  ? "Lic"
                                  : opt === "impedido"
                                    ? "Imp"
                                    : "Aus"}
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
                    agendaItems.map((item, idx) => {
                      const isFocused = activeItem?.id === item.id;
                      const isSecret = item.voting_mode === "secreta";
                      const isDeliberated = ["voting_open", "awaiting_tiebreak", "approved", "rejected"].includes(
                        item.voting_status
                      );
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
                            <div className="space-y-1 min-w-0 flex-1">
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
                                {item.voting_status === "withdrawn" && (
                                  <Badge variant="neutral">Retirada de Pauta</Badge>
                                )}
                                {item.voting_status === "deferred_vista" && (
                                  <Badge variant="amber">Vistas (2d)</Badge>
                                )}
                              </div>
                              <div className="text-sm font-bold text-ink">
                                {item.code_label} — {item.title}
                              </div>
                              <p className="text-muted">{item.summary}</p>
                              {item.discussion_summary && (
                                <p className="text-[11px] text-ink bg-paper/70 px-2 py-1 rounded border border-line/60">
                                  <strong>Debate registrado:</strong> {item.discussion_summary}
                                </p>
                              )}
                              {item.result_notes && (
                                <p className="text-[11px] text-[#34D399] font-medium">{item.result_notes}</p>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={busy || idx === 0}
                                title="Mover para cima na Ordem do Dia"
                                onClick={() => void handleMoveAgenda(idx, -1)}
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={busy || idx === agendaItems.length - 1}
                                title="Mover para baixo na Ordem do Dia"
                                onClick={() => void handleMoveAgenda(idx, 1)}
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                title="Editar matéria ou anotações deliberativas"
                                onClick={() => handleOpenEditAgenda(item)}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              {!isDeliberated && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  title="Remover matéria para Lixeira/Histórico"
                                  onClick={() => {
                                    setDeleteAgendaTarget(item);
                                    setDeleteAgendaReason("");
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red" />
                                </Button>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/60">
                            <Button
                              size="sm"
                              variant={isFocused ? "primary" : "ghost"}
                              disabled={busy}
                              onClick={() =>
                                void runSessionPatch({
                                  activeAgendaItemId: isFocused ? null : item.id,
                                  displayMode: isFocused
                                    ? "pauta"
                                    : item.voting_status === "voting_open"
                                      ? "votacao"
                                      : "pauta",
                                })
                              }
                            >
                              {isFocused ? "Em Foco (Clique p/ Limpar)" : "Focar nos Telões"}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => void handleVotingControl(item.id, "open_discussion")}
                            >
                              Discussão
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => {
                                setInitialAgendaIdForMemory(item.id);
                                setActiveTab("memoria");
                              }}
                            >
                              <MessageSquarePlus className="h-3.5 w-3.5 mr-1" /> Anotar Debate
                            </Button>
                            {item.voting_status !== "voting_open" &&
                              item.voting_status !== "approved" &&
                              item.voting_status !== "rejected" && (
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
                            {item.voting_status !== "approved" &&
                              item.voting_status !== "rejected" &&
                              item.voting_status !== "withdrawn" && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    onClick={() => void handleVotingControl(item.id, "defer_vista")}
                                  >
                                    Vista (2d)
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    onClick={() => void handleVotingControl(item.id, "withdraw")}
                                  >
                                    <XCircle className="h-3.5 w-3.5 mr-1" /> Retirar de Pauta
                                  </Button>
                                </>
                              )}
                            {(item.voting_status === "approved" || item.voting_status === "rejected") && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => {
                                  setRectifyTarget(item);
                                  setRectifyReason("");
                                }}
                              >
                                <RotateCcw className="h-3.5 w-3.5 mr-1" /> Retificar Votação
                              </Button>
                            )}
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
                <form onSubmit={handleQueueSpeaker} className="space-y-2 rounded-xl border border-line bg-surface-muted/30 p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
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
                      onChange={(e) => {
                        const k = e.target.value as PlenarySpeechKind;
                        const presetSec = PLENARY_SPEECH_PRESETS[k]?.seconds ?? 600;
                        setSpeakerForm({
                          ...speakerForm,
                          speechKind: k,
                          allocatedMinutes: String(Math.max(1, Math.round(presetSec / 60))),
                        });
                      }}
                      options={Object.entries(PLENARY_SPEECH_PRESETS).map(([k, p]) => ({
                        value: k,
                        label: p.label,
                      }))}
                    />
                    <Input
                      label="Tempo (min)"
                      type="number"
                      min={1}
                      max={60}
                      value={speakerForm.allocatedMinutes}
                      onChange={(e) => setSpeakerForm({ ...speakerForm, allocatedMinutes: e.target.value })}
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 items-end">
                    <div className="flex-1 w-full">
                      <Input
                        label="Assunto / Tema do Pronunciamento (Opcional)"
                        placeholder="Ex.: Requerimento de pavimentação e atendimento na saúde"
                        value={speakerForm.topic}
                        onChange={(e) => setSpeakerForm({ ...speakerForm, topic: e.target.value })}
                      />
                    </div>
                    <Button type="submit" variant="primary" size="sm" disabled={busy}>
                      <Plus className="h-4 w-4 mr-1" /> Inscrever Orador
                    </Button>
                  </div>
                </form>

                <div className="space-y-2">
                  {speakers.map((sp) => (
                    <div
                      key={sp.id}
                      className={`rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        sp.status === "speaking"
                          ? "border-[#176B52] bg-[#176B52]/10"
                          : "border-line bg-surface-muted/30"
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-ink flex flex-wrap items-center gap-2">
                          <span>#{sp.order_index} · {sp.speaker_name}</span>
                          <Badge variant={sp.status === "speaking" ? "green" : sp.status === "cancelled" ? "red" : "neutral"}>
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
                          {sp.topic ? ` · Tema: ${sp.topic}` : ""}
                        </div>
                        {sp.speech_summary && (
                          <div className="text-[11px] text-ink bg-paper/70 px-2 py-1 rounded border border-line/60 mt-1">
                            <strong>Resumo da fala:</strong> {sp.speech_summary}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {sp.status === "queued" && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busy}
                            onClick={async () => {
                              const r = await managePlenarySpeakerAction(session.id, "start", { speakerId: sp.id });
                              if (!r.success) setError(r.error || "Erro ao conceder palavra.");
                              else {
                                emitPlenaryLocalSync(session.id, "speaker_started", session.chamber_organization_id);
                                await loadBundle();
                              }
                            }}
                          >
                            Conceder Palavra
                          </Button>
                        )}
                        {sp.status === "speaking" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={async () => {
                              const r = await managePlenarySpeakerAction(session.id, "finish", { speakerId: sp.id });
                              if (!r.success) setError(r.error || "Erro ao encerrar fala.");
                              else {
                                emitPlenaryLocalSync(session.id, "speaker_finished", session.chamber_organization_id);
                                await loadBundle();
                              }
                            }}
                          >
                            Encerrar Fala
                          </Button>
                        )}
                        {(sp.status === "queued" || sp.status === "speaking") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            title="Cancelar inscrição de orador"
                            onClick={async () => {
                              const r = await managePlenarySpeakerAction(session.id, "cancel", { speakerId: sp.id });
                              if (!r.success) setError(r.error || "Erro ao cancelar inscrição.");
                              else {
                                emitPlenaryLocalSync(session.id, "speaker_cancelled", session.chamber_organization_id);
                                await loadBundle();
                              }
                            }}
                          >
                            <XCircle className="h-3.5 w-3.5 text-amber-500" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          title="Editar dados ou registrar resumo da fala"
                          onClick={() => {
                            setEditingSpeaker(sp);
                            setEditSpeakerForm({
                              speakerName: sp.speaker_name,
                              speechKind: sp.speech_kind,
                              allocatedMinutes: String(Math.max(1, Math.round(sp.allocated_seconds / 60))),
                              topic: sp.topic || "",
                              speechSummary: sp.speech_summary || "",
                              highlights: sp.highlights || "",
                            });
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          title="Remover inscrição da fila"
                          onClick={() => {
                            setDeleteSpeakerTarget(sp);
                            setDeleteSpeakerReason("");
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ABA NOVA: MEMÓRIA, DISCUSSÕES & HISTÓRICO DA SESSÃO */}
        {activeTab === "memoria" && chamber && (
          <SessionMemoryTab
            session={session}
            chamberId={chamber.id}
            agendaItems={agendaItems}
            councilors={councilors}
            speakers={speakers}
            discussionNotes={discussionNotes}
            historyEvents={historyEvents}
            initialAgendaItemIdForNote={initialAgendaIdForMemory}
            onConsumeInitialAgendaItem={() => setInitialAgendaIdForMemory(null)}
            onRefresh={loadBundle}
            onFeedback={(msg) => setFeedback(msg)}
            onError={(msg) => setError(msg)}
          />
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

      {/* Modal Editar Sessão */}
      <Modal
        isOpen={isEditSessionOpen}
        onClose={() => setIsEditSessionOpen(false)}
        title="Editar Metadados da Sessão Plenária"
      >
        <form onSubmit={handleSaveEditSession} className="space-y-3 text-xs">
          <Input
            label="Título Oficial *"
            value={editSessionForm.title}
            onChange={(e) => setEditSessionForm({ ...editSessionForm, title: e.target.value })}
            required
          />
          <Input
            label="Data e Horário Previsto *"
            type="datetime-local"
            value={editSessionForm.scheduledFor}
            onChange={(e) => setEditSessionForm({ ...editSessionForm, scheduledFor: e.target.value })}
            required
          />
          <Textarea
            label="Observações / Pauta Preliminar"
            rows={3}
            value={editSessionForm.notes}
            onChange={(e) => setEditSessionForm({ ...editSessionForm, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsEditSessionOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Sessão
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Matéria da Pauta */}
      <Modal
        isOpen={Boolean(editingAgendaItem)}
        onClose={() => setEditingAgendaItem(null)}
        title={`Editar Matéria — ${editingAgendaItem?.code_label || ""}`}
        description={
          editingAgendaItem &&
          ["voting_open", "awaiting_tiebreak", "approved", "rejected"].includes(editingAgendaItem.voting_status)
            ? "Matéria já deliberada/aberta: regras de quórum estão bloqueadas para integridade, mas resumo, debates e resultado podem ser anotados."
            : "Atualize os campos regimentais, comparativo ou registros deliberativos da matéria."
        }
      >
        <form onSubmit={handleSaveEditAgenda} className="space-y-3 text-xs">
          {(() => {
            const locked = Boolean(
              editingAgendaItem &&
                ["voting_open", "awaiting_tiebreak", "approved", "rejected"].includes(
                  editingAgendaItem.voting_status
                )
            );
            return (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Select
                    label="Natureza"
                    value={editAgendaForm.itemKind}
                    disabled={locked}
                    onChange={(e) =>
                      setEditAgendaForm({ ...editAgendaForm, itemKind: e.target.value as PlenaryAgendaItemKind })
                    }
                    options={Object.entries(PLENARY_AGENDA_KIND_LABELS).map(([k, v]) => ({
                      value: k,
                      label: v,
                    }))}
                  />
                  <Input
                    label="Código / Número *"
                    value={editAgendaForm.codeLabel}
                    disabled={locked}
                    onChange={(e) => setEditAgendaForm({ ...editAgendaForm, codeLabel: e.target.value })}
                    required
                  />
                  <Select
                    label="Turno"
                    value={editAgendaForm.turnNumber}
                    disabled={locked}
                    onChange={(e) =>
                      setEditAgendaForm({ ...editAgendaForm, turnNumber: e.target.value as "1" | "2" })
                    }
                    options={[
                      { value: "1", label: "1º Turno" },
                      { value: "2", label: "2º Turno" },
                    ]}
                  />
                </div>
                <Input
                  label="Título / Ementa *"
                  value={editAgendaForm.title}
                  disabled={locked}
                  onChange={(e) => setEditAgendaForm({ ...editAgendaForm, title: e.target.value })}
                  required
                />
                <Textarea
                  label="Resumo para Telões"
                  rows={2}
                  value={editAgendaForm.summary}
                  onChange={(e) => setEditAgendaForm({ ...editAgendaForm, summary: e.target.value })}
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    label="Autoria"
                    value={editAgendaForm.authorName}
                    disabled={locked}
                    onChange={(e) => setEditAgendaForm({ ...editAgendaForm, authorName: e.target.value })}
                  />
                  <Select
                    label="Quórum Regimental"
                    value={editAgendaForm.quorumRule}
                    disabled={locked}
                    onChange={(e) =>
                      setEditAgendaForm({ ...editAgendaForm, quorumRule: e.target.value as QuorumRule })
                    }
                    options={[
                      { value: "maioria_simples", label: formatDynamicQuorumLabel("maioria_simples", totalSeats) },
                      { value: "maioria_absoluta", label: formatDynamicQuorumLabel("maioria_absoluta", totalSeats) },
                      { value: "dois_tercos", label: formatDynamicQuorumLabel("dois_tercos", totalSeats) },
                    ]}
                  />
                  <Select
                    label="Modo de Votação"
                    value={editAgendaForm.votingMode}
                    disabled={locked}
                    onChange={(e) =>
                      setEditAgendaForm({ ...editAgendaForm, votingMode: e.target.value as PlenaryVotingMode })
                    }
                    options={[
                      { value: "nominal", label: "Nominal / Eletrônica" },
                      { value: "simbolica", label: "Simbólica" },
                      { value: "secreta", label: "Escrutínio Secreto" },
                    ]}
                  />
                </div>
                {!locked && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Textarea
                      label="Texto Original"
                      rows={2}
                      value={editAgendaForm.originalText}
                      onChange={(e) =>
                        setEditAgendaForm({ ...editAgendaForm, originalText: e.target.value })
                      }
                    />
                    <Textarea
                      label="Redação Proposta"
                      rows={2}
                      value={editAgendaForm.proposedText}
                      onChange={(e) =>
                        setEditAgendaForm({ ...editAgendaForm, proposedText: e.target.value })
                      }
                    />
                  </div>
                )}
                <Textarea
                  label="Síntese do que foi Discutido em Plenário"
                  rows={2}
                  value={editAgendaForm.discussionSummary}
                  onChange={(e) =>
                    setEditAgendaForm({ ...editAgendaForm, discussionSummary: e.target.value })
                  }
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Textarea
                    label="Emendas / Subemendas Aprovadas"
                    rows={2}
                    value={editAgendaForm.approvedAmendmentsSummary}
                    onChange={(e) =>
                      setEditAgendaForm({
                        ...editAgendaForm,
                        approvedAmendmentsSummary: e.target.value,
                      })
                    }
                  />
                  <Textarea
                    label="Despacho / Deliberação Final"
                    rows={2}
                    value={editAgendaForm.deliberationOutcomeText}
                    onChange={(e) =>
                      setEditAgendaForm({
                        ...editAgendaForm,
                        deliberationOutcomeText: e.target.value,
                      })
                    }
                  />
                </div>
              </>
            );
          })()}
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditingAgendaItem(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Matéria
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Excluir Matéria da Pauta */}
      <Modal
        isOpen={Boolean(deleteAgendaTarget)}
        onClose={() => setDeleteAgendaTarget(null)}
        title={`Remover da Pauta — ${deleteAgendaTarget?.code_label || ""}`}
        description="A matéria será movida para a Lixeira auditável com preservação completa do histórico."
      >
        <form onSubmit={handleConfirmDeleteAgenda} className="space-y-3 text-xs">
          <Input
            label="Justificativa / Motivo"
            placeholder="Ex.: Retirado a pedido do autor antes da votação"
            value={deleteAgendaReason}
            onChange={(e) => setDeleteAgendaReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteAgendaTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              Confirmar Remoção
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Retificar Votação */}
      <Modal
        isOpen={Boolean(rectifyTarget)}
        onClose={() => setRectifyTarget(null)}
        title={`Retificar / Anular Votação — ${rectifyTarget?.code_label || ""}`}
        description="A decisão anterior ficará preservada no snapshot imutável do histórico; a matéria volta para 'Em Discussão' para nova chamada."
      >
        <form onSubmit={handleConfirmRectify} className="space-y-3 text-xs">
          <Textarea
            label="Fundamentação Regimental Obrigatória (mín. 5 caracteres) *"
            placeholder="Ex.: Questão de ordem acolhida por erro material no lançamento de quórum (RI Art. 234)."
            rows={3}
            value={rectifyReason}
            onChange={(e) => setRectifyReason(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setRectifyTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="danger" disabled={busy || rectifyReason.trim().length < 5}>
              Confirmar Retificação e Reabrir
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Orador / Síntese de Tribuna */}
      <Modal
        isOpen={Boolean(editingSpeaker)}
        onClose={() => setEditingSpeaker(null)}
        title={`Editar Registro da Tribuna — ${editingSpeaker?.speaker_name || ""}`}
      >
        <form onSubmit={handleSaveEditSpeaker} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Input
              label="Nome em Tela *"
              value={editSpeakerForm.speakerName}
              onChange={(e) => setEditSpeakerForm({ ...editSpeakerForm, speakerName: e.target.value })}
              required
            />
            <Select
              label="Modalidade"
              value={editSpeakerForm.speechKind}
              onChange={(e) =>
                setEditSpeakerForm({ ...editSpeakerForm, speechKind: e.target.value as PlenarySpeechKind })
              }
              options={Object.entries(PLENARY_SPEECH_PRESETS).map(([k, p]) => ({
                value: k,
                label: p.label,
              }))}
            />
            <Input
              label="Tempo Alocado (min)"
              type="number"
              min={1}
              max={60}
              value={editSpeakerForm.allocatedMinutes}
              onChange={(e) =>
                setEditSpeakerForm({ ...editSpeakerForm, allocatedMinutes: e.target.value })
              }
            />
          </div>
          <Input
            label="Tema / Assunto"
            value={editSpeakerForm.topic}
            onChange={(e) => setEditSpeakerForm({ ...editSpeakerForm, topic: e.target.value })}
          />
          <Textarea
            label="Síntese Oficial do Pronunciamento (para Ata e Histórico)"
            rows={3}
            value={editSpeakerForm.speechSummary}
            onChange={(e) => setEditSpeakerForm({ ...editSpeakerForm, speechSummary: e.target.value })}
          />
          <Textarea
            label="Destaques / Compromissos Firmados"
            rows={2}
            value={editSpeakerForm.highlights}
            onChange={(e) => setEditSpeakerForm({ ...editSpeakerForm, highlights: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditingSpeaker(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Pronunciamento
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Excluir Orador */}
      <Modal
        isOpen={Boolean(deleteSpeakerTarget)}
        onClose={() => setDeleteSpeakerTarget(null)}
        title={`Remover Orador — ${deleteSpeakerTarget?.speaker_name || ""}`}
      >
        <form onSubmit={handleConfirmDeleteSpeaker} className="space-y-3 text-xs">
          <Input
            label="Motivo da Remoção (opcional)"
            placeholder="Ex.: Desistência do uso da palavra"
            value={deleteSpeakerReason}
            onChange={(e) => setDeleteSpeakerReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteSpeakerTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              Confirmar Remoção
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Salvar / Editar Preset do Telão LED */}
      <Modal
        isOpen={isPresetModalOpen}
        onClose={() => setIsPresetModalOpen(false)}
        title={presetForm.id ? "Editar Preset do Telão" : "Salvar Configuração Atual como Preset do Telão"}
        description="Preserva layout (Painel LED/Clássico), cores de presença, fonte de transmissão, tarja e bloco inferior para reutilizar ao criar próximas sessões."
      >
        <form onSubmit={handleSaveDisplayPreset} className="space-y-3 text-xs">
          <Input
            label="Nome do Preset *"
            placeholder="Ex.: Painel LED Sessão Ordinária + TV Câmara"
            value={presetForm.name}
            onChange={(e) => setPresetForm({ ...presetForm, name: e.target.value })}
            required
          />
          <Input
            label="Descrição (opcional)"
            value={presetForm.description}
            onChange={(e) => setPresetForm({ ...presetForm, description: e.target.value })}
          />
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={presetForm.isDefault}
              onChange={(e) => setPresetForm({ ...presetForm, isDefault: e.target.checked })}
              className="accent-[#176B52]"
            />
            <span>Definir como preset padrão ao abrir novas sessões</span>
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsPresetModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Preset
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
