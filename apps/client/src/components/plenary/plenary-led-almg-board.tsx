"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PlenaryDisplayPayload } from "./use-plenary-display";
import { PlenaryCountdown } from "./plenary-countdown";
import { NormMarkupRenderer } from "../norm-markup-renderer";
import {
  LED_PRESENCE_THEMES,
  normalizePanelConfig,
  resolveBroadcastEmbedUrl,
} from "../../lib/legislative/plenary-led-utils";
import {
  PLENARY_SESSION_TYPE_LABELS,
  getQuorumThresholds,
} from "../../lib/legislative/plenary-rules";
import type { ChamberCouncilor, PlenaryAgendaItem, PlenaryVote } from "@gabinete360/types";
import {
  BookOpen,
  Camera,
  Landmark,
  Lock,
  Maximize2,
  Mic,
  Minimize2,
  PauseCircle,
  Radio,
  VideoOff,
} from "lucide-react";

const PHASE_LABELS: Record<string, string> = {
  pequeno_expediente: "PEQUENO EXPEDIENTE",
  ordem_do_dia: "ORDEM DO DIA",
  grande_expediente: "GRANDE EXPEDIENTE",
  eleicao_mesa: "ELEIÇÃO DA MESA DIRETORA",
  encerramento: "ENCERRAMENTO",
};

const SHORT_MONTHS = [
  "JAN",
  "FEV",
  "MAR",
  "ABR",
  "MAI",
  "JUN",
  "JUL",
  "AGO",
  "SET",
  "OUT",
  "NOV",
  "DEZ",
];

function formatCompactDateTag(dateInput?: string | null): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) return "HOJE";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = SHORT_MONTHS[d.getMonth()] ?? "MES";
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}.${mm}.${yy}`;
}

function getAgendaRowColor(status: PlenaryAgendaItem["voting_status"]): {
  labelClass: string;
  timeOrStatus: string;
  timeClass: string;
} {
  switch (status) {
    case "voting_open":
    case "awaiting_tiebreak":
      return {
        labelClass: "text-[#F87171] font-extrabold",
        timeOrStatus: "VOTANDO",
        timeClass: "text-[#FACC15] font-extrabold animate-pulse",
      };
    case "in_discussion":
      return {
        labelClass: "text-[#38BDF8] font-bold",
        timeOrStatus: "DISCUSSÃO",
        timeClass: "text-[#38BDF8] font-bold",
      };
    case "approved":
      return {
        labelClass: "text-slate-100 font-semibold",
        timeOrStatus: "APROVADO",
        timeClass: "text-[#34D399] font-bold",
      };
    case "rejected":
      return {
        labelClass: "text-slate-400 line-through",
        timeOrStatus: "REJEITADO",
        timeClass: "text-red-400 font-semibold",
      };
    case "withdrawn":
    case "deferred_vista":
      return {
        labelClass: "text-slate-400",
        timeOrStatus: status === "deferred_vista" ? "VISTAS" : "RETIRADA",
        timeClass: "text-amber-300",
      };
    default:
      return {
        labelClass: "text-[#F87171]/95 font-semibold",
        timeOrStatus: "EM PAUTA",
        timeClass: "text-white/90 font-bold",
      };
  }
}

export function PlenaryLedAlmgBoard({
  data,
  nowClock,
  serverClockOffsetMs = 0,
}: {
  data: PlenaryDisplayPayload;
  nowClock: string;
  serverClockOffsetMs?: number;
}) {
  const session = data.session!;
  const councilors = useMemo(() => data.councilors ?? [], [data.councilors]);
  const attendance = useMemo(() => data.attendance ?? [], [data.attendance]);
  const agendaItems = useMemo(() => data.agendaItems ?? [], [data.agendaItems]);
  const activeItem = data.activeItem ?? null;
  const openVotes = useMemo(() => data.openVotes ?? [], [data.openVotes]);
  const secretReceipts = useMemo(() => data.secretReceipts ?? [], [data.secretReceipts]);
  const mesaCandidates = useMemo(() => data.mesaCandidates ?? [], [data.mesaCandidates]);
  const speakers = useMemo(() => data.speakers ?? [], [data.speakers]);
  const activeSpeakers = useMemo(
    () => speakers.filter((s) => s.status !== "cancelled" && s.status !== "completed"),
    [speakers]
  );
  const councilorMap = useMemo(() => new Map(councilors.map((c) => [c.id, c])), [councilors]);
  const projectedNormNode = data.projectedNormNode ?? null;

  const panelCfg = useMemo(() => normalizePanelConfig(session.panel_config), [session.panel_config]);
  const theme = LED_PRESENCE_THEMES[panelCfg.presence_color_theme];
  const totalSeats = data.legislature?.total_seats || Math.max(9, councilors.length || 15);
  const thresholds = getQuorumThresholds(totalSeats);

  const attMap = useMemo(() => new Map(attendance.map((a) => [a.councilor_id, a.status])), [attendance]);
  const openVoteMap = useMemo(() => new Map(openVotes.map((v) => [v.councilor_id, v])), [openVotes]);
  const secretSet = useMemo(() => new Set(secretReceipts.map((r) => r.councilor_id)), [secretReceipts]);

  const presentCount = useMemo(
    () => attendance.filter((a) => a.status === "presente").length,
    [attendance]
  );
  const excusedCount = useMemo(
    () => attendance.filter((a) => a.status === "licenciado" || a.status === "impedido").length,
    [attendance]
  );

  const activeSpeaker = useMemo(
    () =>
      speakers.find((s) => s.id === session.active_speaker_id) ||
      speakers.find((s) => s.status === "speaking") ||
      null,
    [speakers, session.active_speaker_id]
  );

  const halfIdx = Math.ceil(councilors.length / 2);
  const leftCouncilors = useMemo(() => councilors.slice(0, halfIdx), [councilors, halfIdx]);
  const rightCouncilors = useMemo(() => councilors.slice(halfIdx), [councilors, halfIdx]);

  const isSecretBallot = activeItem?.voting_mode === "secreta";
  const showVotationStrip =
    session.display_mode === "votacao" ||
    activeItem?.voting_status === "voting_open" ||
    activeItem?.voting_status === "awaiting_tiebreak";

  // Câmera HDMI / USB Local para o computador do Telão
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const startLocalCamera = async (deviceId?: string, isCancelled?: () => boolean) => {
    setCameraError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Navegador não suporta captura de câmera local nesta tela.");
      return;
    }
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      const constraints: MediaStreamConstraints = {
        video: deviceId ? { deviceId: { exact: deviceId } } : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (isCancelled?.()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (!isCancelled?.()) {
        setCameraDevices(devices.filter((d) => d.kind === "videoinput"));
      }
    } catch {
      if (!isCancelled?.()) {
        setCameraError("Permita acesso à câmera / placa HDMI USB neste computador para projetar o sinal ao vivo.");
      }
    }
  };

  useEffect(() => {
    if (panelCfg.broadcast_source_type !== "local_camera") {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      return;
    }
    let cancelled = false;
    void startLocalCamera(selectedDeviceId || undefined, () => cancelled);
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [panelCfg.broadcast_source_type, selectedDeviceId]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignora bloqueio de fullscreen programático fora de gesto
    }
  };

  const embedInfo = useMemo(
    () => resolveBroadcastEmbedUrl(panelCfg.broadcast_url),
    [panelCfg.broadcast_url]
  );

  const densityCompact = councilors.length > 17;
  const phaseUpper = PHASE_LABELS[session.current_phase] || session.current_phase.toUpperCase();
  const sessionTypeUpper = (
    PLENARY_SESSION_TYPE_LABELS[session.session_type] || "REUNIÃO DE PLENÁRIO"
  ).toUpperCase();
  const tickerTitle = panelCfg.ticker_custom_text || sessionTypeUpper;
  const dateCompact = formatCompactDateTag(session.scheduled_for);
  const fullDateBr = new Date(Date.now() + serverClockOffsetMs).toLocaleDateString("pt-BR");
  const clockHm = nowClock ? nowClock.slice(0, 5) : "--:--";

  const renderCouncilorRow = (c: ChamberCouncilor) => {
    const presence = attMap.get(c.id) || "ausente";
    const vote: PlenaryVote | undefined = openVoteMap.get(c.id);
    const hasSecret = secretSet.has(c.id);

    let nameColor = theme.absentNameClass;
    if (presence === "presente") nameColor = theme.presentNameClass;
    else if (presence === "licenciado") nameColor = theme.licensedNameClass;
    else if (presence === "impedido") nameColor = theme.impededNameClass;

    let rightToken: React.ReactNode = panelCfg.show_party_column ? (
      <span className="text-slate-300/80 font-semibold tracking-wide shrink-0">
        {(c.party || "S/P").toUpperCase()}
      </span>
    ) : null;

    if (showVotationStrip && presence === "presente") {
      if (isSecretBallot && hasSecret) {
        rightToken = (
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[#34D399] font-extrabold text-[10px]">
            VOTOU 🔒
          </span>
        );
      } else if (!isSecretBallot && vote) {
        if (vote.choice === "sim") {
          rightToken = (
            <span className="px-1.5 py-0.5 rounded bg-emerald-600/80 text-white font-extrabold text-[10px]">
              SIM
            </span>
          );
        } else if (vote.choice === "nao") {
          rightToken = (
            <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-white font-extrabold text-[10px]">
              NÃO
            </span>
          );
        } else if (vote.choice === "impedido") {
          rightToken = (
            <span className="px-1.5 py-0.5 rounded bg-purple-600/90 text-white font-extrabold text-[10px]">
              IMP
            </span>
          );
        } else {
          rightToken = (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/90 text-slate-950 font-extrabold text-[10px]">
              ABST
            </span>
          );
        }
      }
    }

    return (
      <div
        key={c.id}
        className={`flex items-center justify-between gap-2 border-b border-white/[0.06] ${
          densityCompact ? "py-1 text-xs" : "py-1.5 text-sm xl:text-[15px]"
        }`}
      >
        <span className={`font-extrabold uppercase tracking-tight truncate ${nameColor}`}>
          {c.parliamentary_name}
        </span>
        {rightToken && <div className="text-[11px] xl:text-xs shrink-0">{rightToken}</div>}
      </div>
    );
  };

  return (
    <div className="min-h-screen xl:min-h-[100dvh] bg-gradient-to-b from-[#1C2029] via-[#13161D] to-[#0A0C10] text-white grid grid-cols-1 xl:grid-cols-[23%_54%_23%]">
      {/* LATERAL ESQUERDA — Primeira Metade dos Vereadores */}
      <aside className="order-2 xl:order-1 border-b xl:border-b-0 xl:border-r border-white/10 bg-black/25 px-4 py-3 flex flex-col justify-between min-w-0">
        <div className="space-y-0.5">
          <div className="flex items-center justify-between pb-1.5 mb-1 border-b border-white/15 text-[10px] font-bold uppercase tracking-widest text-slate-400">
            <span>PARLAMENTAR</span>
            <span>{showVotationStrip ? (panelCfg.show_party_column ? "PARTIDO / VOTO" : "VOTO") : panelCfg.show_party_column ? "PARTIDO" : ""}</span>
          </div>
          {leftCouncilors.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Aguardando cadastro dos vereadores ({totalSeats} cadeiras).
            </div>
          ) : (
            leftCouncilors.map(renderCouncilorRow)
          )}
        </div>

        <div className="pt-2 mt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
          <span className={`font-bold ${theme.presentNameClass}`}>● Presente</span>
          <span className={`font-bold ${theme.licensedNameClass}`}>● Lic./Imped.</span>
          <span className={theme.absentNameClass}>● Ausente</span>
        </div>
      </aside>

      {/* CENTRO — Transmissão Ao Vivo + Tarja Vermelha + Título/Votação + Bloco Inferior Pauta/Relógio */}
      <section className="order-1 xl:order-2 flex flex-col justify-between px-3 sm:px-5 py-3 gap-2.5 min-w-0">
        {/* 1. JANELA DE TRANSMISSÃO + TARJA */}
        <div className="rounded-lg overflow-hidden border border-white/15 bg-black shadow-2xl">
          <div className="relative w-full aspect-video xl:aspect-auto xl:h-[38vh] bg-[#0B0D12] flex items-center justify-center">
            {panelCfg.broadcast_source_type === "local_camera" ? (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                {cameraError && (
                  <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center p-4 text-center gap-2">
                    <Camera className="h-8 w-8 text-amber-400" />
                    <p className="text-xs text-slate-200 max-w-sm">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => void startLocalCamera(selectedDeviceId || undefined)}
                      className="px-3 py-1.5 rounded bg-[#C81E2B] text-white text-xs font-bold cursor-pointer"
                    >
                      Ativar Captura / Câmera
                    </button>
                  </div>
                )}
                {cameraDevices.length > 1 && (
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => setSelectedDeviceId(e.target.value)}
                    title="Selecionar Câmera / Placa HDMI"
                    className="absolute top-2 left-2 bg-black/75 border border-white/20 rounded px-2 py-1 text-[11px] text-white"
                  >
                    <option value="">Câmera padrão</option>
                    {cameraDevices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Câmera ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                )}
              </>
            ) : panelCfg.broadcast_source_type === "youtube" && embedInfo.kind === "iframe" && embedInfo.src ? (
              <iframe
                src={embedInfo.src}
                title={`Transmissão ao vivo — ${data.chamber?.name || "Câmara Municipal"}`}
                className="w-full h-full border-0"
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            ) : panelCfg.broadcast_source_type === "stream_url" && embedInfo.src ? (
              <video
                src={embedInfo.src}
                autoPlay
                muted
                playsInline
                controls
                className="w-full h-full object-cover"
              />
            ) : (
              /* Fallback Institucional: Orador ativo na Tribuna ou Estúdio da Casa */
              <div className="w-full h-full bg-gradient-to-br from-[#12161F] via-[#1B2230] to-[#0D1017] flex flex-col items-center justify-center p-6 text-center gap-3">
                {activeSpeaker ? (
                  <>
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#C81E2B] text-[11px] font-extrabold uppercase tracking-wider">
                      <Mic className="h-3.5 w-3.5" /> NA TRIBUNA AO VIVO
                    </div>
                    <div className="text-2xl sm:text-3xl font-extrabold text-white">
                      {activeSpeaker.speaker_name}
                    </div>
                    {activeSpeaker.topic && (
                      <p className="text-xs sm:text-sm text-slate-300 max-w-xl line-clamp-2">
                        {activeSpeaker.topic}
                      </p>
                    )}
                    <PlenaryCountdown
                      durationSeconds={session.timer_duration_seconds}
                      elapsedSeconds={session.timer_elapsed_seconds}
                      isRunning={session.timer_running}
                      startedAt={session.timer_started_at}
                      serverClockOffsetMs={serverClockOffsetMs}
                      size="lg"
                    />
                  </>
                ) : (
                  <>
                    <div className="h-14 w-14 rounded-2xl bg-white/5 border border-white/15 flex items-center justify-center">
                      {panelCfg.broadcast_source_type !== "none" ? (
                        <VideoOff className="h-7 w-7 text-slate-400" />
                      ) : (
                        <Landmark className="h-7 w-7 text-[#C6A23D]" />
                      )}
                    </div>
                    <div className="text-lg sm:text-2xl font-extrabold tracking-tight text-white">
                      {data.chamber?.name || "Câmara Municipal"}
                    </div>
                    <div className="text-xs text-slate-400">
                      {panelCfg.broadcast_source_type === "youtube" ||
                      panelCfg.broadcast_source_type === "stream_url"
                        ? "Configure um link HTTPS válido na Mesa Diretora para iniciar o vídeo."
                        : data.legislature?.name || "Plenário Digital Ao Vivo"}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Indicador AO VIVO + Botão Fullscreen discreto */}
            <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
              {session.status !== "closed" && (
                <span className="inline-flex items-center gap-1 rounded bg-black/75 border border-white/15 px-2 py-0.5 text-[10px] font-bold text-[#F87171]">
                  <Radio className="h-3 w-3 animate-pulse" /> AO VIVO
                </span>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title="Tela Cheia"
                className="rounded bg-black/70 border border-white/15 p-1 text-slate-300 hover:text-white cursor-pointer"
              >
                {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {/* Faixa Vermelha Ticker (idêntica à referência ALMG) */}
          <div className="bg-gradient-to-r from-[#8B151E] via-[#D41F2E] to-[#991B1B] px-4 py-1 flex items-center justify-between gap-2 text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-white">
            <span className="truncate">
              | {tickerTitle} | {dateCompact} |
            </span>
            <span className="shrink-0 opacity-95">{data.chamber?.name}</span>
          </div>
          <div className="bg-[#181B22] px-4 py-1 flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wide text-slate-200 border-t border-white/10">
            <span className="truncate text-amber-300">
              {activeItem ? `${activeItem.code_label} — ${activeItem.title}` : "SEM MATÉRIA ATIVA SELECIONADA"}
            </span>
            <span className="shrink-0 text-white">{phaseUpper}</span>
          </div>
        </div>

        {/* 2. TÍTULO CENTRAL DA REUNIÃO + PLACAR/NORMA CONTEXTUAL */}
        <div className="text-center space-y-2 py-0.5">
          <h1 className="text-xl sm:text-2xl xl:text-[28px] font-extrabold uppercase tracking-wide text-white leading-tight drop-shadow">
            {session.session_number}ª {sessionTypeUpper} — {session.title}
          </h1>

          {session.display_mode === "intervalo" && (
            <div className="mx-auto inline-flex items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-950/60 px-4 py-1.5 text-sm font-extrabold text-amber-300">
              <PauseCircle className="h-4 w-4" /> SESSÃO SUSPENSA / INTERVALO
            </div>
          )}

          {session.display_mode === "norma" && projectedNormNode && (
            <div className="rounded-lg border border-[#34D399]/40 bg-[#0D1628] p-2.5 text-left space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-[#34D399]">
                <BookOpen className="h-3.5 w-3.5" /> {projectedNormNode.code_label}
              </div>
              <div className="bg-surface border border-line rounded-md p-2.5 max-h-36 overflow-y-auto">
                <NormMarkupRenderer
                  markup={projectedNormNode.consolidated_markup}
                  cleanText={projectedNormNode.clean_text}
                  mode="consolidated"
                  className="text-xs text-ink"
                />
              </div>
            </div>
          )}

          {session.display_mode === "tribuna" && (panelCfg.broadcast_source_type !== "none" || !activeSpeaker) && (
            <div className="rounded-lg border border-[#34D399]/40 bg-[#0D1628] px-4 py-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 text-left">
                <Mic className="h-4 w-4 text-[#34D399] shrink-0" />
                <span className="font-bold text-xs sm:text-sm text-white truncate">
                  {activeSpeaker?.speaker_name || session.timer_label || "Tribuna Livre"}
                </span>
              </div>
              <PlenaryCountdown
                durationSeconds={session.timer_duration_seconds}
                elapsedSeconds={session.timer_elapsed_seconds}
                isRunning={session.timer_running}
                startedAt={session.timer_started_at}
                serverClockOffsetMs={serverClockOffsetMs}
                size="sm"
              />
            </div>
          )}

          {session.display_mode === "eleicao_mesa" && activeItem?.item_kind === "eleicao_cargo" && mesaCandidates.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-w-2xl mx-auto">
              {mesaCandidates.map((cand) => {
                const cou = councilorMap.get(cand.councilor_id);
                return (
                  <div
                    key={cand.id}
                    className={`rounded border px-2.5 py-1.5 text-left ${
                      cand.is_winner ? "border-[#34D399] bg-[#176B52]/25" : "border-slate-700 bg-black/40"
                    }`}
                  >
                    <div className="text-[11px] font-bold text-white truncate">
                      {cou?.parliamentary_name || "Candidato"}
                    </div>
                    <div className="text-[10px] text-amber-300 font-semibold">
                      {activeItem.voting_status === "voting_open" ? "Urna Sigilosa" : `${cand.votes_received} votos`}
                      {cand.is_winner ? " · ELEITO" : ""}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {showVotationStrip && activeItem && (
            <div className="grid grid-cols-4 gap-2 max-w-2xl mx-auto">
              {isSecretBallot && activeItem.voting_status === "voting_open" ? (
                <div className="col-span-4 rounded-lg border border-amber-500/50 bg-amber-950/50 px-3 py-1.5 text-xs font-extrabold text-amber-200 flex items-center justify-center gap-2">
                  <Lock className="h-4 w-4" /> VOTAÇÃO SECRETA EM ANDAMENTO · URNA: {secretReceipts.length} VOTOS
                </div>
              ) : (
                <>
                  <div className="rounded bg-[#176B52]/30 border border-[#34D399]/50 py-1 px-2">
                    <span className="text-[10px] font-bold text-[#34D399] mr-1.5">SIM</span>
                    <span className="text-lg font-extrabold text-white">{activeItem.votes_yes}</span>
                  </div>
                  <div className="rounded bg-red-950/60 border border-red-500/60 py-1 px-2">
                    <span className="text-[10px] font-bold text-red-400 mr-1.5">NÃO</span>
                    <span className="text-lg font-extrabold text-white">{activeItem.votes_no}</span>
                  </div>
                  <div className="rounded bg-amber-950/50 border border-amber-500/50 py-1 px-2">
                    <span className="text-[10px] font-bold text-amber-300 mr-1.5">ABST</span>
                    <span className="text-lg font-extrabold text-white">{activeItem.votes_abstain}</span>
                  </div>
                  <div className="rounded bg-slate-800/90 border border-slate-600 py-1 px-2 flex items-center justify-center text-[11px] font-extrabold text-amber-300">
                    {activeItem.voting_status === "approved"
                      ? "APROVADO"
                      : activeItem.voting_status === "rejected"
                        ? "REJEITADO"
                        : activeItem.voting_status === "awaiting_tiebreak"
                          ? "DESEMPATE"
                          : "EM VOTAÇÃO"}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* 3. RODAPÉ CENTRO — Pauta da Reunião (Esquerda) + Contagem & Relógio (Direita) */}
        <div className="grid grid-cols-1 md:grid-cols-[67%_33%] gap-3 items-stretch">
          {/* Bloco Pautas / Oradores */}
          <div className="rounded-lg border border-white/15 bg-black/35 overflow-hidden flex flex-col">
            <div className="bg-gradient-to-r from-[#7F1D1D] via-[#9E1B24] to-[#7F1D1D] px-3 py-1 text-center text-xs sm:text-sm font-extrabold uppercase tracking-wider text-white">
              {panelCfg.bottom_panel_mode === "oradores"
                ? "Tribuna & Oradores Inscritos"
                : panelCfg.bottom_panel_mode === "misto"
                  ? "Pauta da Sessão & Tribuna"
                  : "Pautas da Reunião — Ordem do Dia"}
            </div>
            <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs flex-1 content-start">
              {panelCfg.bottom_panel_mode === "oradores" ? (
                activeSpeakers.length === 0 ? (
                  <div className="col-span-2 text-center py-4 text-slate-400">
                    Nenhum orador inscrito na Tribuna no momento.
                  </div>
                ) : (
                  <>
                    {activeSpeakers.slice(0, 8).map((sp) => (
                      <div
                        key={sp.id}
                        className="flex items-center justify-between gap-2 border-b border-white/10 py-1"
                      >
                        <span
                          className={`truncate font-semibold ${
                            sp.status === "speaking" ? "text-[#FACC15] font-extrabold" : "text-[#F87171]"
                          }`}
                        >
                          {sp.speaker_name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-white">
                          {Math.round(sp.allocated_seconds / 60)}m ·{" "}
                          {sp.status === "speaking" ? "FALANDO" : "FILA"}
                        </span>
                      </div>
                    ))}
                    {activeSpeakers.length > 8 && (
                      <div className="col-span-2 text-center text-[10px] text-slate-400 pt-1">
                        + {activeSpeakers.length - 8} orador(es) na fila
                      </div>
                    )}
                  </>
                )
              ) : agendaItems.length === 0 ? (
                <div className="col-span-2 text-center py-4 text-slate-400">
                  Pauta em preparação pela Secretaria Legislativa.
                </div>
              ) : (
                <>
                  {agendaItems.slice(0, panelCfg.bottom_panel_mode === "misto" ? 6 : 8).map((item) => {
                    const rowMeta = getAgendaRowColor(item.voting_status);
                    const isActiveRow = activeItem?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 border-b border-white/10 py-1 px-1 rounded ${
                          isActiveRow ? "bg-white/[0.07]" : ""
                        }`}
                      >
                        <span className={`truncate ${rowMeta.labelClass}`}>
                          {item.code_label} · {item.title}
                        </span>
                        <span className={`shrink-0 text-[10px] font-mono ${rowMeta.timeClass}`}>
                          {rowMeta.timeOrStatus}
                        </span>
                      </div>
                    );
                  })}
                  {panelCfg.bottom_panel_mode === "misto" &&
                    activeSpeakers.slice(0, 2).map((sp) => (
                      <div
                        key={sp.id}
                        className="flex items-center justify-between gap-2 border-b border-white/10 py-1 px-1"
                      >
                        <span className="truncate text-[#38BDF8] font-semibold">
                          🎤 {sp.speaker_name}
                        </span>
                        <span className="shrink-0 text-[10px] font-mono text-amber-300">
                          {sp.status === "speaking" ? "TRIBUNA" : "ORADOR"}
                        </span>
                      </div>
                    ))}
                </>
              )}
            </div>
          </div>

          {/* Bloco Totais de Presença + Relógio Gigante */}
          <div className="flex flex-col justify-between gap-2">
            <div className="rounded-lg border border-slate-500/50 bg-[#1B2029]/90 px-3.5 py-2 space-y-1 text-sm sm:text-base font-extrabold">
              <div className="flex items-center justify-between">
                <span className={theme.presentCountClass}>Plenário</span>
                <span className={`font-mono ${theme.presentCountClass}`}>{presentCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className={theme.licensedCountClass}>Lic./Imped.</span>
                <span className={`font-mono ${theme.licensedCountClass}`}>{excusedCount}</span>
              </div>
              <div className="flex items-center justify-between border-t border-white/15 pt-1 text-white">
                <span>Total</span>
                <span className="font-mono">
                  {presentCount + excusedCount}{" "}
                  <span className="text-xs font-normal text-slate-400">/ {totalSeats}</span>
                </span>
              </div>
              <div className="text-[10px] font-medium text-slate-400 text-right">
                Abs: {thresholds.absoluteMajority} · 2/3: {thresholds.twoThirds}
              </div>
            </div>

            <div className="text-center leading-none space-y-0.5 py-1">
              <div className="font-mono text-3xl sm:text-4xl font-extrabold text-white tracking-tight tabular-nums">
                {clockHm}
              </div>
              <div className="font-mono text-xs sm:text-sm font-bold text-slate-300">{fullDateBr}</div>
              {data.livePresencePin && (
                <div className="text-[10px] font-mono font-bold text-amber-300 pt-0.5">
                  PIN PRESENÇA: {data.livePresencePin}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* LATERAL DIREITA — Segunda Metade dos Vereadores */}
      <aside className="order-3 border-t xl:border-t-0 xl:border-l border-white/10 bg-black/25 px-4 py-3 flex flex-col justify-between min-w-0">
        <div className="space-y-0.5">
          <div className="flex items-center justify-between pb-1.5 mb-1 border-b border-white/15 text-[10px] font-bold uppercase tracking-widest text-slate-400">
            <span>PARLAMENTAR</span>
            <span>{showVotationStrip ? (panelCfg.show_party_column ? "PARTIDO / VOTO" : "VOTO") : panelCfg.show_party_column ? "PARTIDO" : ""}</span>
          </div>
          {rightCouncilors.map(renderCouncilorRow)}
        </div>

        <div className="pt-2 mt-2 border-t border-white/10 flex items-center justify-between gap-2 text-[10px] text-slate-400">
          <span className="truncate">{data.chamber?.name}</span>
          <span className="font-mono shrink-0">{presentCount}/{totalSeats} PRES.</span>
        </div>
      </aside>
    </div>
  );
}
