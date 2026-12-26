"use client";

import React, { Suspense, useMemo } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { usePlenaryDisplay } from "@/components/plenary/use-plenary-display";
import { PlenaryDisplayShell } from "@/components/plenary/plenary-display-shell";
import { PlenaryLedAlmgBoard } from "@/components/plenary/plenary-led-almg-board";
import { PlenaryCountdown } from "@/components/plenary/plenary-countdown";
import { NormMarkupRenderer } from "@/components/norm-markup-renderer";
import {
  MESA_ROLE_LABELS,
  PLENARY_AGENDA_KIND_LABELS,
  PLENARY_SPEECH_PRESETS,
  formatDynamicQuorumLabel,
} from "@/lib/legislative/plenary-rules";
import { BookOpen, CheckCircle2, Crown, Lock, Mic, PauseCircle, Vote } from "lucide-react";

function TelaoPrincipalContent() {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const slug = params?.slug || "";
  const sessionId = searchParams.get("sessionId") || undefined;
  const token = searchParams.get("token") || undefined;
  const layoutOverride = searchParams.get("layout");

  const { loading, data, nowClock, serverClockOffsetMs, submitPin } = usePlenaryDisplay({
    slug,
    sessionId,
    token,
  });

  const session = data?.session;
  const useLedLayout = Boolean(
    session &&
      !data?.requiresToken &&
      !data?.secretSessionLock &&
      (layoutOverride === "led" || (layoutOverride !== "classic" && session.panel_layout === "led_almg"))
  );
  const councilors = useMemo(() => data?.councilors ?? [], [data?.councilors]);
  const attendance = useMemo(() => data?.attendance ?? [], [data?.attendance]);
  const activeItem = data?.activeItem;
  const openVotes = useMemo(() => data?.openVotes ?? [], [data?.openVotes]);
  const secretReceipts = useMemo(() => data?.secretReceipts ?? [], [data?.secretReceipts]);
  const mesaCandidates = data?.mesaCandidates ?? [];
  const speakers = useMemo(() => data?.speakers ?? [], [data?.speakers]);
  const projectedNormNode = data?.projectedNormNode;

  const attMap = useMemo(() => new Map(attendance.map((a) => [a.councilor_id, a.status])), [attendance]);
  const openVoteMap = useMemo(() => new Map(openVotes.map((v) => [v.councilor_id, v])), [openVotes]);
  const secretSet = useMemo(
    () => new Set(secretReceipts.map((r) => r.councilor_id)),
    [secretReceipts]
  );
  const councilorMap = useMemo(() => new Map(councilors.map((c) => [c.id, c])), [councilors]);

  const activeSpeaker = useMemo(
    () => speakers.find((s) => s.id === session?.active_speaker_id) || speakers.find((s) => s.status === "speaking") || null,
    [speakers, session?.active_speaker_id]
  );
  const nextSpeakers = useMemo(
    () => speakers.filter((s) => s.status === "queued").slice(0, 3),
    [speakers]
  );

  const isSecretBallot = activeItem?.voting_mode === "secreta";
  const showVotationBoard =
    session?.display_mode === "votacao" ||
    session?.display_mode === "eleicao_mesa" ||
    activeItem?.voting_status === "voting_open" ||
    activeItem?.voting_status === "awaiting_tiebreak";

  return (
    <PlenaryDisplayShell
      variant="principal"
      loading={loading}
      data={data}
      nowClock={nowClock}
      onSubmitPin={submitPin}
      fullBleed={useLedLayout}
    >
      {session && useLedLayout && data ? (
        <PlenaryLedAlmgBoard data={data} nowClock={nowClock} serverClockOffsetMs={serverClockOffsetMs} />
      ) : session ? (
        <div className="space-y-6">
          {/* MODO NORMA AO VIVO (Questão de Ordem / RI Art. 152) */}
          {session.display_mode === "norma" && (
            projectedNormNode ? (
              <div className="rounded-2xl border border-[#176B52]/50 bg-[#0D1628] p-8 space-y-4">
                <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#34D399]">
                  <BookOpen className="h-5 w-5" /> Dispositivo Regimental / Legal Projetado (RI Art. 152)
                </div>
                <div className="text-2xl font-extrabold text-white">
                  {projectedNormNode.code_label}
                  {projectedNormNode.heading ? ` — ${projectedNormNode.heading}` : ""}
                </div>
                <div className="text-xs text-slate-400">{projectedNormNode.path_breadcrumb}</div>
                <div className="rounded-xl p-6 bg-surface border border-line">
                  <NormMarkupRenderer
                    markup={projectedNormNode.consolidated_markup}
                    cleanText={projectedNormNode.clean_text}
                    mode="consolidated"
                    className="text-base leading-relaxed"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-10 text-center text-slate-300">
                Modo Norma Ativo — selecione um artigo na Mesa Diretora para projetar no Telão.
              </div>
            )
          )}

          {/* MODO INTERVALO / SUSPENSÃO */}
          {session.display_mode === "intervalo" && (
            <div className="rounded-2xl border border-amber-500/40 bg-[#0D1628] p-12 text-center space-y-4">
              <PauseCircle className="h-16 w-16 text-[#FBBF24] mx-auto" />
              <h2 className="text-4xl font-extrabold text-[#FBBF24]">SESSÃO SUSPENSA / INTERVALO</h2>
              <p className="text-lg text-slate-300">
                Retorno aos trabalhos em instantes por determinação da Presidência.
              </p>
            </div>
          )}

          {/* MODO TRIBUNA & CRONÔMETRO HERO */}
          {session.display_mode === "tribuna" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-8 rounded-2xl border border-slate-700/80 bg-[#0D1628] p-10 text-center space-y-6">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#176B52]/20 border border-[#34D399]/30 text-[#34D399] text-sm font-bold">
                  <Mic className="h-4 w-4" /> TRIBUNA DO PLENÁRIO
                </div>
                <div className="text-3xl sm:text-5xl font-extrabold text-white">
                  {activeSpeaker?.speaker_name || session.timer_label || "Orador na Tribuna"}
                </div>
                {activeSpeaker && (
                  <div className="text-lg text-slate-300">
                    {PLENARY_SPEECH_PRESETS[activeSpeaker.speech_kind]?.label}
                    {activeSpeaker.topic ? ` · Tema: ${activeSpeaker.topic}` : ""}
                  </div>
                )}
                <div className="py-4">
                  <PlenaryCountdown
                    durationSeconds={session.timer_duration_seconds}
                    elapsedSeconds={session.timer_elapsed_seconds}
                    isRunning={session.timer_running}
                    startedAt={session.timer_started_at}
                    serverClockOffsetMs={serverClockOffsetMs}
                    size="hero"
                  />
                </div>
              </div>

              <div className="lg:col-span-4 rounded-2xl border border-slate-800 bg-[#0D1628] p-6 space-y-4">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400">
                  Próximos Oradores Inscritos
                </h3>
                {nextSpeakers.length === 0 ? (
                  <p className="text-sm text-slate-500">Nenhum orador aguardando na fila.</p>
                ) : (
                  <div className="space-y-3">
                    {nextSpeakers.map((sp, i) => (
                      <div key={sp.id} className="rounded-xl border border-slate-800 bg-[#060B16] p-3.5">
                        <div className="font-bold text-white">
                          {i + 1}º · {sp.speaker_name}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {PLENARY_SPEECH_PRESETS[sp.speech_kind]?.label}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODO PAUTA / VOTAÇÃO / ELEIÇÃO DA MESA */}
          {(session.display_mode === "pauta" ||
            session.display_mode === "votacao" ||
            session.display_mode === "eleicao_mesa") && (
            <>
              {activeItem ? (
                <div className="space-y-6">
                  {/* Card Principal da Matéria */}
                  <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-3 py-1 rounded-lg bg-[#176B52]/20 border border-[#34D399]/30 text-[#34D399] text-xs font-bold uppercase">
                          {PLENARY_AGENDA_KIND_LABELS[activeItem.item_kind]}
                        </span>
                        <span className="px-3 py-1 rounded-lg bg-slate-800 text-slate-200 text-xs font-semibold">
                          {activeItem.turn_number}º Turno
                        </span>
                        <span className="px-3 py-1 rounded-lg bg-slate-800 text-amber-300 text-xs font-semibold">
                          Quórum: {formatDynamicQuorumLabel(activeItem.quorum_rule, data?.legislature?.total_seats || 15)}
                        </span>
                        {isSecretBallot && (
                          <span className="px-3 py-1 rounded-lg bg-red-900/40 border border-red-500/40 text-red-300 text-xs font-bold flex items-center gap-1">
                            <Lock className="h-3.5 w-3.5" /> ESCRUTÍNIO SECRETO
                          </span>
                        )}
                      </div>
                      {activeItem.author_name && (
                        <div className="text-sm text-slate-300">
                          Autoria: <strong className="text-white">{activeItem.author_name}</strong>
                        </div>
                      )}
                    </div>

                    <h2 className="text-2xl sm:text-4xl font-extrabold text-white leading-tight">
                      {activeItem.code_label} — {activeItem.title}
                    </h2>
                    <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-5xl">
                      {activeItem.summary}
                    </p>

                    {/* Pareceres das Comissões */}
                    {activeItem.commission_opinions?.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {activeItem.commission_opinions.map((op, i) => (
                          <span
                            key={i}
                            className="px-3 py-1 rounded-full text-xs border border-slate-700 bg-[#060B16] text-slate-200"
                          >
                            {op.commission}: <strong className="uppercase text-[#34D399]">{op.status}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Resultados Eleição da Mesa Diretora */}
                  {activeItem.item_kind === "eleicao_cargo" && mesaCandidates.length > 0 && (
                    <div className="rounded-2xl border border-[#C6A23D]/40 bg-[#0D1628] p-5 space-y-3">
                      <div className="text-sm font-bold text-[#C6A23D] flex items-center gap-2 uppercase tracking-wider">
                        <Crown className="h-4 w-4" />
                        Apuração — {MESA_ROLE_LABELS[mesaCandidates[0]?.mesa_role || "presidente"]}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {mesaCandidates.map((cand) => {
                          const cou = councilorMap.get(cand.councilor_id);
                          const showCandPhoto = session.show_councilor_photos !== false;
                          return (
                            <div
                              key={cand.id}
                              className={`rounded-xl border p-4 flex items-center justify-between gap-2 ${
                                cand.is_winner
                                  ? "border-[#34D399] bg-[#176B52]/20"
                                  : "border-slate-700 bg-[#060B16]"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {showCandPhoto && cou?.avatar_url && (
                                  <img
                                    src={cou.avatar_url}
                                    alt={cou.parliamentary_name}
                                    onError={(e) => {
                                      e.currentTarget.style.display = "none";
                                    }}
                                    className="h-9 w-9 rounded-full object-cover border border-slate-600 shrink-0"
                                  />
                                )}
                                <div className="min-w-0">
                                  <div className="font-bold text-lg text-white truncate">
                                    {cou?.parliamentary_name || "Candidato"}
                                  </div>
                                  <div className="text-xs text-slate-400">{cou?.party || "S/P"}</div>
                                </div>
                              </div>
                              <div className="text-right">
                                {activeItem.voting_status === "voting_open" ? (
                                  <span className="text-xs text-amber-300 font-semibold flex items-center gap-1">
                                    <Lock className="h-3.5 w-3.5" /> Sigiloso
                                  </span>
                                ) : (
                                  <div className="text-3xl font-extrabold text-[#34D399]">
                                    {cand.votes_received}
                                  </div>
                                )}
                                {cand.is_winner && (
                                  <div className="text-xs font-bold text-[#34D399] mt-0.5">ELEITO</div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Placar & Grade dos 15 Vereadores */}
                  {showVotationBoard && (
                    <div className="space-y-4">
                      {/* Placar Gigante */}
                      {!isSecretBallot || activeItem.voting_status !== "voting_open" ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                          <div className="rounded-2xl bg-[#176B52]/20 border border-[#176B52] p-4 text-center">
                            <div className="text-xs font-bold text-[#34D399]">VOTOS SIM</div>
                            <div className="text-5xl font-extrabold text-white mt-1">
                              {activeItem.votes_yes}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-red-950/50 border border-red-600/60 p-4 text-center">
                            <div className="text-xs font-bold text-red-400">VOTOS NÃO</div>
                            <div className="text-5xl font-extrabold text-white mt-1">
                              {activeItem.votes_no}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-amber-950/40 border border-amber-500/60 p-4 text-center">
                            <div className="text-xs font-bold text-amber-300">ABSTENÇÕES / BRANCOS</div>
                            <div className="text-5xl font-extrabold text-white mt-1">
                              {activeItem.votes_abstain}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-slate-900 border border-slate-700 p-4 text-center flex flex-col justify-center">
                            <div className="text-xs font-bold text-slate-400">SITUAÇÃO</div>
                            <div className="text-xl font-extrabold text-[#34D399] mt-1 flex items-center justify-center gap-1.5">
                              {activeItem.voting_status === "approved" && (
                                <>
                                  <CheckCircle2 className="h-6 w-6" /> APROVADO
                                </>
                              )}
                              {activeItem.voting_status === "rejected" && (
                                <span className="text-red-400">REJEITADO</span>
                              )}
                              {activeItem.voting_status === "awaiting_tiebreak" && (
                                <span className="text-amber-300">EMPATE · PRESIDÊNCIA</span>
                              )}
                              {activeItem.voting_status === "voting_open" && (
                                <span className="text-amber-300 flex items-center gap-1">
                                  <Vote className="h-5 w-5" /> VOTAÇÃO ABERTA
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-2xl border border-amber-500/40 bg-[#0D1628] p-4 flex items-center justify-between">
                          <div className="flex items-center gap-2 text-amber-300 font-bold">
                            <Lock className="h-5 w-5" />
                            Votação Secreta em Andamento — Votos Depositados na Urna: {secretReceipts.length}
                          </div>
                          <span className="text-xs text-slate-400">
                            Sigilo preservado (RI Art. 231). Resultado total será exibido ao encerrar.
                          </span>
                        </div>
                      )}

                      {activeItem.result_notes && (
                        <div className="rounded-xl border border-[#34D399]/40 bg-[#176B52]/15 px-5 py-3 text-base font-semibold text-[#34D399]">
                          {activeItem.result_notes}
                        </div>
                      )}

                      {/* Grade das 15 Cadeiras Parlamentares */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                        {councilors.map((c) => {
                          const presence = attMap.get(c.id) || "ausente";
                          const openV = openVoteMap.get(c.id);
                          const hasSec = secretSet.has(c.id);
                          const showPhoto = session.show_councilor_photos !== false;
                          const initials = c.parliamentary_name
                            .replace(/^ver\.?\s*/i, "")
                            .trim()
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((w) => w[0]?.toUpperCase() || "")
                            .join("") || "VR";

                          let statusLabel = "AUSENTE";
                          let cardStyle = "border-slate-800 bg-[#0A1122] text-slate-400";
                          let pillStyle = "bg-slate-800 text-slate-400";

                          if (presence === "impedido") {
                            statusLabel = "IMPEDIDO";
                            cardStyle = "border-purple-600/60 bg-purple-950/30 text-white";
                            pillStyle = "bg-purple-700 text-white";
                          } else if (presence === "licenciado") {
                            statusLabel = "LICENCIADO";
                            cardStyle = "border-indigo-500/60 bg-indigo-950/30 text-white";
                            pillStyle = "bg-indigo-700 text-white";
                          } else if (presence === "presente") {
                            if (isSecretBallot) {
                              if (hasSec) {
                                statusLabel = "VOTO REGISTRADO 🔒";
                                cardStyle = "border-[#176B52] bg-[#176B52]/15 text-white";
                                pillStyle = "bg-[#176B52] text-white";
                              } else {
                                statusLabel = "AGUARDANDO";
                                cardStyle = "border-slate-700 bg-[#0D1628] text-white";
                                pillStyle = "bg-slate-700 text-slate-200";
                              }
                            } else if (openV) {
                              if (openV.choice === "sim") {
                                statusLabel = "SIM";
                                cardStyle = "border-[#176B52] bg-[#176B52]/25 text-white";
                                pillStyle = "bg-[#176B52] text-white";
                              } else if (openV.choice === "nao") {
                                statusLabel = "NÃO";
                                cardStyle = "border-red-600 bg-red-950/40 text-white";
                                pillStyle = "bg-red-600 text-white";
                              } else if (openV.choice === "impedido") {
                                statusLabel = "IMPEDIDO";
                                cardStyle = "border-purple-600 bg-purple-950/40 text-white";
                                pillStyle = "bg-purple-700 text-white";
                              } else {
                                statusLabel = "ABSTENÇÃO";
                                cardStyle = "border-amber-500 bg-amber-950/40 text-white";
                                pillStyle = "bg-amber-600 text-white";
                              }
                            } else if (session.presiding_councilor_id === c.id) {
                              statusLabel = "PRESIDÊNCIA";
                              cardStyle = "border-[#C6A23D]/70 bg-[#C6A23D]/10 text-white";
                              pillStyle = "bg-[#C6A23D]/30 text-amber-200";
                            } else {
                              statusLabel = "PRESENTE";
                              cardStyle = "border-slate-700 bg-[#0D1628] text-white";
                              pillStyle = "bg-slate-700 text-slate-200";
                            }
                          }

                          return (
                            <div
                              key={c.id}
                              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${cardStyle}`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {showPhoto && (
                                  <div className="h-11 w-11 shrink-0 rounded-full overflow-hidden border border-slate-600/70 bg-slate-800 flex items-center justify-center text-xs font-extrabold text-white">
                                    {c.avatar_url ? (
                                      <img
                                        src={c.avatar_url}
                                        alt={c.parliamentary_name}
                                        onError={(e) => {
                                          e.currentTarget.style.display = "none";
                                        }}
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <span>{initials}</span>
                                    )}
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] font-mono text-slate-300">
                                    {c.seat_number ? `CADEIRA #${c.seat_number}` : "VEREADOR(A)"}
                                  </div>
                                  <div className="font-bold text-sm text-white truncate">
                                    {c.parliamentary_name}
                                  </div>
                                  <div className="text-[11px] text-slate-300">{c.party || "S/P"}</div>
                                </div>
                              </div>
                              <div className={`px-2.5 py-1 rounded-md text-[11px] font-extrabold text-center ${pillStyle}`}>
                                {statusLabel}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-800 bg-[#0D1628] p-12 text-center text-slate-400">
                  Aguardando definição da matéria da Ordem do Dia pela Mesa Diretora.
                </div>
              )}
            </>
          )}
        </div>
      ) : null}
    </PlenaryDisplayShell>
  );
}

export default function TelaoPrincipalPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#060B16]" />}>
      <TelaoPrincipalContent />
    </Suspense>
  );
}
