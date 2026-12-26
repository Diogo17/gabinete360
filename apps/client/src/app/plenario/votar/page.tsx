"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ClientShell } from "@/components/client-shell";
import { useOrganization } from "@/lib/tenant/context";
import { createClient } from "@/lib/supabase/client";
import {
  castPlenaryVoteAction,
  getPlenarySessionBundleAction,
  listPlenarySessionsAction,
  managePlenarySpeakerAction,
  markPlenaryAttendanceAction,
} from "@/lib/actions/plenary";
import {
  PLENARY_SESSION_TYPE_LABELS,
  PLENARY_SPEECH_PRESETS,
  formatDynamicQuorumLabel,
} from "@/lib/legislative/plenary-rules";
import { computeWordDiffTokens } from "@/lib/legislative/version-compare";
import {
  emitPlenaryLocalSync,
  subscribePlenaryLocalSync,
} from "@/lib/legislative/plenary-broadcast";
import type {
  ChamberCouncilor,
  PlenaryAgendaItem,
  PlenaryAttendance,
  PlenaryMesaCandidate,
  PlenarySecretReceipt,
  PlenarySession,
  PlenarySpeechKind,
  PlenaryVote,
  PlenaryVoteChoice,
} from "@gabinete360/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  NoticeBanner,
  Select,
  SkeletonLoader,
} from "@gabinete360/ui";
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mic,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Vote,
} from "lucide-react";

function TerminalVotacaoContent() {
  const searchParams = useSearchParams();
  const initialSessionId = searchParams.get("sessionId") || "";
  const initialPinParam = searchParams.get("pin") || "";
  const { organization } = useOrganization();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptToast, setReceiptToast] = useState<string | null>(null);

  const [sessions, setSessions] = useState<PlenarySession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState(initialSessionId);

  const [session, setSession] = useState<PlenarySession | null>(null);
  const [totalSeats, setTotalSeats] = useState<number>(15);
  const [myCouncilor, setMyCouncilor] = useState<ChamberCouncilor | null>(null);
  const [attendance, setAttendance] = useState<PlenaryAttendance[]>([]);
  const [agendaItems, setAgendaItems] = useState<PlenaryAgendaItem[]>([]);
  const [votes, setVotes] = useState<PlenaryVote[]>([]);
  const [secretReceipts, setSecretReceipts] = useState<PlenarySecretReceipt[]>([]);
  const [mesaCandidates, setMesaCandidates] = useState<PlenaryMesaCandidate[]>([]);
  const [councilors, setCouncilors] = useState<ChamberCouncilor[]>([]);

  const [pinInput, setPinInput] = useState(initialPinParam);
  const [liveVotePin, setLiveVotePin] = useState(initialPinParam);
  const [needsLivePinPrompt, setNeedsLivePinPrompt] = useState(false);
  const [pendingChoice, setPendingChoice] = useState<PlenaryVoteChoice | null>(null);
  const [pendingCandidateId, setPendingCandidateId] = useState<string | null>(null);
  const [speechKind, setSpeechKind] = useState<PlenarySpeechKind>("questao_de_ordem");
  const [speechTopic, setSpeechTopic] = useState("");

  useEffect(() => {
    if (!organization?.id) {
      setLoading(false);
      return;
    }
    listPlenarySessionsAction(organization.id).then((res) => {
      if (!res.success) {
        setError(res.error || "Não foi possível carregar as sessões plenárias.");
        setLoading(false);
        return;
      }
      if (res.sessions) {
        setSessions(res.sessions);
        setSelectedSessionId((prev) => {
          if (prev) return prev;
          const live =
            res.sessions?.find((s) => s.status === "in_voting") ||
            res.sessions?.find((s) => s.status === "open") ||
            res.sessions?.find((s) => s.status === "suspended") ||
            res.sessions?.[0];
          return live?.id ?? "";
        });
      }
      if (!res.sessions?.length) setLoading(false);
    });
  }, [organization?.id]);

  const loadBundle = useCallback(async () => {
    if (!selectedSessionId) return;
    const res = await getPlenarySessionBundleAction(selectedSessionId);
    if (!res.success || !res.session) {
      setError(res.error || "Não foi possível carregar o terminal da sessão.");
      setLoading(false);
      return;
    }
    setSession(res.session);
    if (res.legislature?.total_seats) setTotalSeats(res.legislature.total_seats);
    setMyCouncilor(res.myCouncilor ?? null);
    setCouncilors(res.councilors ?? []);
    setAttendance(res.attendance ?? []);
    setAgendaItems(res.agendaItems ?? []);
    setVotes(res.votes ?? []);
    setSecretReceipts(res.secretReceipts ?? []);
    setMesaCandidates(res.mesaCandidates ?? []);
    setLoading(false);
  }, [selectedSessionId]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  useEffect(() => {
    setPendingChoice(null);
    setPendingCandidateId(null);
    setLiveVotePin("");
    setNeedsLivePinPrompt(false);
  }, [selectedSessionId, session?.active_agenda_item_id]);

  useEffect(() => {
    if (!selectedSessionId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`plenary:${selectedSessionId}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "sync" }, () => void loadBundle())
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_sessions", filter: `id=eq.${selectedSessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_agenda_items", filter: `session_id=eq.${selectedSessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_attendance", filter: `session_id=eq.${selectedSessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_votes", filter: `session_id=eq.${selectedSessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_secret_receipts", filter: `session_id=eq.${selectedSessionId}` },
        () => void loadBundle()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "plenary_mesa_candidates", filter: `session_id=eq.${selectedSessionId}` },
        () => void loadBundle()
      )
      .subscribe();

    const unsubLocal = subscribePlenaryLocalSync({ sessionId: selectedSessionId }, () => {
      void loadBundle();
    });
    const poll = setInterval(() => void loadBundle(), 12000);

    return () => {
      clearInterval(poll);
      unsubLocal();
      void supabase.removeChannel(channel);
    };
  }, [selectedSessionId, loadBundle]);

  const activeItem = useMemo(
    () =>
      session?.active_agenda_item_id
        ? agendaItems.find((a) => a.id === session.active_agenda_item_id) ?? null
        : null,
    [agendaItems, session?.active_agenda_item_id]
  );

  const myAttendance = useMemo(
    () => (myCouncilor ? attendance.find((a) => a.councilor_id === myCouncilor.id) : null),
    [attendance, myCouncilor]
  );

  const myOpenVote = useMemo(
    () =>
      myCouncilor && activeItem
        ? votes.find((v) => v.agenda_item_id === activeItem.id && v.councilor_id === myCouncilor.id)
        : null,
    [votes, myCouncilor, activeItem]
  );

  const mySecretReceipt = useMemo(
    () =>
      myCouncilor && activeItem
        ? secretReceipts.find(
            (r) => r.agenda_item_id === activeItem.id && r.councilor_id === myCouncilor.id
          )
        : null,
    [secretReceipts, myCouncilor, activeItem]
  );

  const diffTokens = useMemo(() => {
    if (!activeItem?.original_text && !activeItem?.proposed_text) return [];
    return computeWordDiffTokens(activeItem.original_text || "", activeItem.proposed_text || "");
  }, [activeItem?.original_text, activeItem?.proposed_text]);

  const councilorMap = useMemo(() => new Map(councilors.map((c) => [c.id, c])), [councilors]);

  const itemCandidates = useMemo(() => {
    if (!activeItem) return [];
    return mesaCandidates.filter((c) => c.agenda_item_id === activeItem.id && c.is_eligible);
  }, [mesaCandidates, activeItem]);

  const handleConfirmPresence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const needsPin = session.require_live_pin_to_vote !== false;
      const res = await markPlenaryAttendanceAction(session.id, {
        status: "presente",
        pin: needsPin ? pinInput : undefined,
        via: needsPin ? "pin" : "portal",
      });
      if (!res.success) {
        setError(res.error || "Falha ao registrar presença.");
        return;
      }
      setReceiptToast("Presença digital confirmada em Plenário!");
      emitPlenaryLocalSync(session.id, "terminal_attendance", session.chamber_organization_id);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVote = async () => {
    if (!activeItem || !session) return;
    const requirePin = livePinNeedsRefresh || needsLivePinPrompt;
    if (requirePin && !liveVotePin.trim()) {
      setError("Informe o PIN atual de 6 dígitos exibido no Telão para validar seu voto.");
      return;
    }
    setBusy(true);
    setError(null);
    setReceiptToast(null);
    try {
      const res = await castPlenaryVoteAction(activeItem.id, {
        choice: pendingChoice || undefined,
        candidateId: pendingCandidateId || undefined,
        asTiebreak: activeItem.voting_status === "awaiting_tiebreak",
        pin: liveVotePin.trim() || undefined,
      });
      if (!res.success) {
        if ("requiresLivePin" in res && res.requiresLivePin) {
          setNeedsLivePinPrompt(true);
        }
        setError(res.error || "Não foi possível registrar seu voto.");
        return;
      }
      setNeedsLivePinPrompt(false);
      setLiveVotePin("");
      setPendingChoice(null);
      setPendingCandidateId(null);
      setReceiptToast(
        res.secret
          ? `Voto secreto depositado na urna com sigilo absoluto! Recibo: ${res.receiptHash}`
          : `Voto registrado na chamada nominal! Recibo: ${res.receiptHash}`
      );
      emitPlenaryLocalSync(session.id, "vote_cast", session.chamber_organization_id);
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const handleRequestSpeech = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const res = await managePlenarySpeakerAction(session.id, "queue", {
        speechKind,
        topic: speechTopic,
      });
      if (!res.success) {
        setError(res.error || "Não foi possível solicitar a palavra.");
        return;
      }
      setSpeechTopic("");
      setReceiptToast("Inscrição na tribuna enviada para a Mesa Diretora!");
      await loadBundle();
    } finally {
      setBusy(false);
    }
  };

  const isPresident = Boolean(myCouncilor && session?.presiding_councilor_id === myCouncilor.id);
  const presidentBlockedOpen = Boolean(
    isPresident &&
      activeItem &&
      activeItem.voting_mode === "nominal" &&
      activeItem.quorum_rule === "maioria_simples" &&
      activeItem.voting_status === "voting_open"
  );
  const livePinNeedsRefresh = Boolean(
    myAttendance?.status === "presente" &&
      session?.require_live_pin_to_vote !== false &&
      myAttendance.checked_in_via !== "mesa" &&
      myAttendance.verified_pin_snapshot !== session?.attendance_pin
  );

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Plenário Digital", href: "/legislativo/plenario" },
        { label: "Terminal de Votação", current: true },
      ]}
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/legislativo/plenario">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1" /> Sessões
            </Button>
          </Link>
        </div>
      }
    >
      <div className="space-y-4 max-w-4xl mx-auto">
        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {receiptToast && (
          <NoticeBanner variant="info">
            <strong>Confirmação:</strong> {receiptToast}
          </NoticeBanner>
        )}

        {sessions.length > 1 && (
          <Select
            label="Sessão Plenária Conectada"
            value={selectedSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
            options={sessions.map((s) => ({
              value: s.id,
              label: `[${
                s.status === "in_voting"
                  ? "EM VOTAÇÃO"
                  : s.status === "open"
                    ? "ABERTA"
                    : s.status === "suspended"
                      ? "SUSPENSA"
                      : s.status === "closed"
                        ? "ENCERRADA"
                        : s.status === "cancelled"
                          ? "CANCELADA"
                          : "AGENDADA"
              }] ${s.title} (${PLENARY_SESSION_TYPE_LABELS[s.session_type]})`,
            }))}
          />
        )}

        {loading ? (
          <SkeletonLoader count={5} />
        ) : !session ? (
          <NoticeBanner variant="info">
            <strong>Nenhuma sessão ativa:</strong> Abra ou selecione uma sessão em Plenário Digital para habilitar este terminal.
          </NoticeBanner>
        ) : (
          <>
            {/* Status da Identificação Parlamentar */}
            <Card>
              <CardContent className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase font-semibold text-muted">Vereador(a) Autenticado(a)</div>
                  <div className="text-base font-bold text-ink mt-0.5">
                    {myCouncilor
                      ? `${myCouncilor.seat_number ? `#${myCouncilor.seat_number} · ` : ""}${myCouncilor.parliamentary_name} (${myCouncilor.party || "S/P"})`
                      : "Conta administrativa / Operador (sem cadeira nominal vinculada)"}
                  </div>
                  {!myCouncilor && (
                    <p className="text-xs text-muted mt-1">
                      Para votar nominalmente ou em escrutínio secreto como parlamentar, entre com o login do vereador cadastrado em /legislativo/vereadores.
                    </p>
                  )}
                </div>

                {myCouncilor && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={myAttendance?.status === "presente" ? "green" : "amber"}>
                      {myAttendance?.status === "presente" ? "Presença Confirmada" : "Presença Pendente"}
                    </Badge>
                    {myAttendance?.status === "presente" && (
                      <Badge
                        variant={
                          myAttendance.checked_in_via === "mesa" || !livePinNeedsRefresh
                            ? "blue"
                            : "amber"
                        }
                      >
                        {myAttendance.checked_in_via === "mesa"
                          ? "Validado pela Mesa"
                          : livePinNeedsRefresh
                            ? "Novo PIN exigido"
                            : "PIN Presencial Ativo"}
                      </Badge>
                    )}
                    {isPresident && <Badge variant="amber">Presidência da Sessão</Badge>}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Registro de Presença via PIN ou Chamada Remota (RI Art. 32) */}
            {myCouncilor && myAttendance?.status !== "presente" && (
              <Card className="border-[#C6A23D]/40 bg-[#C6A23D]/5">
                <CardHeader>
                  <CardTitle className="text-sm flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-[#C6A23D]" />
                    {session.require_live_pin_to_vote !== false
                      ? "Autenticação Presencial em Plenário (Celular / Tablet — RI Art. 32)"
                      : "Validação de Presença Online (Modo Chamada Livre / Sessão Remota)"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-xs text-muted">
                    {session.require_live_pin_to_vote !== false
                      ? "Digite o código de 6 dígitos exibido agora nos Telões do Plenário para confirmar sua presença física na votação."
                      : "A Mesa Diretora liberou a validação sem PIN para esta sessão híbrida/remota. Confirme sua presença em 1 clique para liberar seu voto."}
                  </p>
                  <form onSubmit={handleConfirmPresence} className="flex flex-col sm:flex-row gap-2.5 sm:items-end">
                    {session.require_live_pin_to_vote !== false && (
                      <Input
                        label="PIN Presencial do Telão *"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="6 dígitos..."
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        className="w-full sm:max-w-[200px] min-h-[48px] text-center text-lg font-mono tracking-[0.2em]"
                        required
                      />
                    )}
                    <Button type="submit" variant="primary" size="lg" className="w-full sm:w-auto" disabled={busy}>
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />
                      {session.require_live_pin_to_vote !== false
                        ? "Autenticar Presença"
                        : "Confirmar Presença Online (1 Clique)"}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            )}

            {/* Cédula Eletrônica Contextual */}
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Vote className="h-4 w-4 text-[#176B52]" />
                    Matéria em Foco na Ordem do Dia
                  </CardTitle>
                  {activeItem && (
                    <div className="flex items-center gap-1.5">
                      <Badge variant="neutral">{formatDynamicQuorumLabel(activeItem.quorum_rule, totalSeats)}</Badge>
                      <Badge variant={activeItem.voting_mode === "secreta" ? "red" : "neutral"}>
                        {activeItem.voting_mode === "secreta" ? (
                          <>
                            <Lock className="h-3 w-3 mr-1" /> Escrutínio Secreto
                          </>
                        ) : (
                          `Votação ${activeItem.voting_mode}`
                        )}
                      </Badge>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                {!activeItem ? (
                  <p className="text-muted">Aguardando a Mesa Diretora colocar matéria em pauta.</p>
                ) : (
                  <>
                    <div>
                      <div className="text-base font-bold text-ink">
                        {activeItem.code_label} — {activeItem.title}
                      </div>
                      <p className="text-muted mt-1 leading-relaxed">{activeItem.summary}</p>
                    </div>

                    {diffTokens.length > 0 && (
                      <div className="rounded-lg border border-line bg-surface-muted/40 p-3 space-y-1.5">
                        <div className="text-[11px] font-semibold text-muted uppercase">
                          Comparativo Original vs. Redação Proposta
                        </div>
                        <div className="leading-relaxed">
                          {diffTokens.map((tk, i) =>
                            tk.kind === "removed" ? (
                              <del key={i} className="bg-red/15 text-red px-0.5 rounded line-through">
                                {tk.text}
                              </del>
                            ) : tk.kind === "added" ? (
                              <ins key={i} className="bg-[#176B52]/25 text-[#34D399] px-0.5 rounded no-underline font-medium">
                                {tk.text}
                              </ins>
                            ) : (
                              <span key={i}>{tk.text}</span>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {/* Estado da Votação */}
                    {activeItem.voting_status !== "voting_open" &&
                    activeItem.voting_status !== "awaiting_tiebreak" ? (
                      <div className="rounded-lg border border-line p-4 text-center text-muted">
                        Status da votação: <strong>{activeItem.voting_status}</strong>. Aguarde a Presidência abrir a votação eletrônica.
                      </div>
                    ) : !myCouncilor ? (
                      <div className="rounded-lg border border-dashed border-line p-4 text-center text-muted">
                        Votação aberta em plenário — conecte um usuário Vereador para habilitar a cédula individual.
                      </div>
                    ) : presidentBlockedOpen ? (
                      <NoticeBanner variant="warning">
                        <strong>Voto da Presidência Reservado ao Desempate (RI Art. 86 e Art. 228):</strong> Em votação nominal de maioria simples, o Presidente vota somente se houver empate.
                      </NoticeBanner>
                    ) : (activeItem.voting_mode === "secreta" && mySecretReceipt) ||
                      (activeItem.voting_mode !== "secreta" && myOpenVote) ? (
                      <div className="rounded-xl border border-[#176B52]/40 bg-[#176B52]/10 p-4 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-[#34D399] font-semibold">
                          <ShieldCheck className="h-5 w-5" />
                          <span>
                            {mySecretReceipt
                              ? `Voto secreto depositado! Recibo: ${mySecretReceipt.receipt_hash}`
                              : `Seu voto (${myOpenVote?.choice.toUpperCase()}) foi computado! Recibo: ${myOpenVote?.receipt_hash}`}
                          </span>
                        </div>
                      </div>
                    ) : activeItem.item_kind === "eleicao_cargo" ? (
                      <div className="space-y-3">
                        <div className="font-semibold text-ink">
                          Selecione o candidato em escrutínio secreto (RI Art. 8º):
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {itemCandidates.map((cand) => {
                            const cou = councilorMap.get(cand.councilor_id);
                            const selected = pendingCandidateId === cand.id;
                            return (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() => {
                                  setPendingCandidateId(cand.id);
                                  setPendingChoice(null);
                                }}
                                className={`p-3 rounded-xl border text-left transition ${
                                  selected
                                    ? "border-[#176B52] bg-[#176B52]/15 text-ink"
                                    : "border-line hover:border-[#176B52]/60"
                                }`}
                              >
                                <div className="font-bold text-sm">{cou?.parliamentary_name || "Vereador"}</div>
                                <div className="text-[11px] text-muted">{cou?.party || "S/P"}</div>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => {
                              setPendingCandidateId("branco");
                              setPendingChoice(null);
                            }}
                            className={`p-3 rounded-xl border text-left transition ${
                              pendingCandidateId === "branco"
                                ? "border-[#D97706] bg-[#D97706]/15 text-ink"
                                : "border-line hover:border-[#D97706]/60"
                            }`}
                          >
                            <div className="font-bold text-sm">Voto em Branco</div>
                            <div className="text-[11px] text-muted">Não contabilizado para candidato</div>
                          </button>
                        </div>

                        {(pendingCandidateId && (livePinNeedsRefresh || needsLivePinPrompt)) && (
                          <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2">
                            <div className="text-xs font-bold text-ink">
                              Confirmação Presencial na Hora da Votação
                            </div>
                            <Input
                              label="PIN de 6 dígitos exibido agora no Telão *"
                              inputMode="numeric"
                              maxLength={6}
                              placeholder="Ex.: 482910"
                              value={liveVotePin}
                              onChange={(e) => setLiveVotePin(e.target.value)}
                              className="min-h-[48px] text-center font-mono text-lg tracking-[0.2em]"
                              required
                            />
                          </div>
                        )}

                        {pendingCandidateId && (
                          <Button
                            variant="primary"
                            size="lg"
                            className="w-full min-h-[52px]"
                            disabled={busy}
                            onClick={handleConfirmVote}
                          >
                            <Lock className="h-4 w-4 mr-2" /> Confirmar Voto Secreto na Urna
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <button
                            type="button"
                            onClick={() => setPendingChoice("sim")}
                            className={`min-h-[56px] sm:min-h-[82px] p-4 rounded-xl border font-bold text-sm flex sm:flex-col items-center justify-center gap-2 transition ${
                              pendingChoice === "sim"
                                ? "bg-[#176B52] text-white border-[#176B52] shadow-md"
                                : "border-line hover:border-[#176B52] text-[#34D399]"
                            }`}
                          >
                            <ThumbsUp className="h-5 w-5 sm:h-6 sm:w-6" /> SIM (Aprovar)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingChoice("nao")}
                            className={`min-h-[56px] sm:min-h-[82px] p-4 rounded-xl border font-bold text-sm flex sm:flex-col items-center justify-center gap-2 transition ${
                              pendingChoice === "nao"
                                ? "bg-[#DC2626] text-white border-[#DC2626] shadow-md"
                                : "border-line hover:border-[#DC2626] text-[#F87171]"
                            }`}
                          >
                            <ThumbsDown className="h-5 w-5 sm:h-6 sm:w-6" /> NÃO (Rejeitar)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingChoice("abstencao")}
                            className={`min-h-[56px] sm:min-h-[82px] p-4 rounded-xl border font-bold text-sm flex sm:flex-col items-center justify-center gap-2 transition ${
                              pendingChoice === "abstencao"
                                ? "bg-[#D97706] text-white border-[#D97706] shadow-md"
                                : "border-line hover:border-[#D97706] text-[#FBBF24]"
                            }`}
                          >
                            ABSTENÇÃO
                          </button>
                        </div>

                        {(pendingChoice && (livePinNeedsRefresh || needsLivePinPrompt)) && (
                          <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2">
                            <div className="text-xs font-bold text-ink">
                              Confirmação Presencial Exigida (PIN Rotacionado / Remoto)
                            </div>
                            <Input
                              label="PIN de 6 dígitos exibido agora no Telão *"
                              inputMode="numeric"
                              maxLength={6}
                              placeholder="Ex.: 482910"
                              value={liveVotePin}
                              onChange={(e) => setLiveVotePin(e.target.value)}
                              className="min-h-[48px] text-center font-mono text-lg tracking-[0.2em]"
                              required
                            />
                          </div>
                        )}

                        {pendingChoice && (
                          <Button
                            variant="primary"
                            size="lg"
                            className="w-full min-h-[52px]"
                            disabled={busy}
                            onClick={handleConfirmVote}
                          >
                            <CheckCircle2 className="h-4 w-4 mr-2" />
                            Confirmar Definitivamente: {pendingChoice.toUpperCase()}
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            {/* Inscrição na Tribuna / Questão de Ordem */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Mic className="h-4 w-4 text-[#176B52]" />
                  Solicitar Palavra na Tribuna / Questão de Ordem
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
                <Select
                  label="Tipo de Pronunciamento"
                  value={speechKind}
                  onChange={(e) => setSpeechKind(e.target.value as PlenarySpeechKind)}
                  options={Object.entries(PLENARY_SPEECH_PRESETS).map(([k, v]) => ({
                    value: k,
                    label: v.label,
                  }))}
                />
                <Input
                  label="Assunto / Artigo (Opcional)"
                  placeholder="Ex.: RI Art. 152 ou Saúde"
                  value={speechTopic}
                  onChange={(e) => setSpeechTopic(e.target.value)}
                />
                <Button variant="secondary" disabled={busy || !myCouncilor} onClick={handleRequestSpeech}>
                  <Mic className="h-4 w-4 mr-1.5" /> Pedir Inscrição
                </Button>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </ClientShell>
  );
}

export default function PlenaryVoteTerminalPage() {
  return (
    <Suspense
      fallback={
        <ClientShell
          breadcrumbs={[
            { label: "Início", href: "/dashboard" },
            { label: "Terminal de Votação", current: true },
          ]}
        >
          <SkeletonLoader count={5} />
        </ClientShell>
      }
    >
      <TerminalVotacaoContent />
    </Suspense>
  );
}
