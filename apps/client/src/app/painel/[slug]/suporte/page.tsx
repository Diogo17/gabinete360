"use client";

import React, { Suspense, useMemo } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { usePlenaryDisplay } from "@/components/plenary/use-plenary-display";
import { PlenaryDisplayShell } from "@/components/plenary/plenary-display-shell";
import { NormMarkupRenderer } from "@/components/norm-markup-renderer";
import { PlenaryCountdown } from "@/components/plenary/plenary-countdown";
import {
  PLENARY_AGENDA_KIND_LABELS,
  formatDynamicQuorumLabel,
} from "@/lib/legislative/plenary-rules";
import { computeWordDiffTokens } from "@/lib/legislative/version-compare";
import { BookOpen, Clock, FileDiff, FileText, GitMerge, KeyRound, ListChecks } from "lucide-react";

function TelaoSuporteContent() {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const slug = params?.slug || "";
  const sessionId = searchParams.get("sessionId") || undefined;
  const token = searchParams.get("token") || undefined;

  const { loading, data, nowClock, submitPin } = usePlenaryDisplay({ slug, sessionId, token });

  const session = data?.session;
  const agendaItems = useMemo(() => data?.agendaItems ?? [], [data?.agendaItems]);
  const activeItem = data?.activeItem;
  const projectedNormNode = data?.projectedNormNode;

  const relatedAmendments = useMemo(() => {
    if (!activeItem) return [];
    const targetParentId = activeItem.parent_agenda_item_id || activeItem.id;
    return agendaItems.filter(
      (a) =>
        a.id !== activeItem.id &&
        (a.parent_agenda_item_id === targetParentId || a.id === targetParentId)
    );
  }, [agendaItems, activeItem]);

  const incidentalQueue = useMemo(
    () =>
      agendaItems.filter(
        (a) =>
          a.item_kind === "requerimento_incidental" &&
          (a.voting_status === "pending" || a.voting_status === "voting_open")
      ),
    [agendaItems]
  );

  const diffTokens = useMemo(() => {
    if (!activeItem?.original_text && !activeItem?.proposed_text) return [];
    return computeWordDiffTokens(activeItem.original_text || "", activeItem.proposed_text || "");
  }, [activeItem?.original_text, activeItem?.proposed_text]);

  return (
    <PlenaryDisplayShell
      variant="suporte"
      loading={loading}
      data={data}
      nowClock={nowClock}
      onSubmitPin={submitPin}
    >
      {session && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Coluna Principal Técnica: Texto Lado a Lado + Resumo IA + Pareceres */}
          <div className="xl:col-span-8 space-y-5">
            {activeItem ? (
              <>
                <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded bg-[#176B52]/20 border border-[#34D399]/30 text-[#34D399] text-xs font-bold uppercase">
                        {PLENARY_AGENDA_KIND_LABELS[activeItem.item_kind]}
                      </span>
                      <span className="text-xs text-slate-300 font-semibold">
                        Quórum: {formatDynamicQuorumLabel(activeItem.quorum_rule, data?.legislature?.total_seats || 15)}
                      </span>
                    </div>
                    {(activeItem.item_kind === "emenda" || activeItem.item_kind === "substitutivo") && (
                      <span className="px-2.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-xs font-semibold">
                        Regra RI Art. 224 § 2º: Votada antes do projeto principal
                      </span>
                    )}
                  </div>
                  <h2 className="text-2xl font-extrabold text-white">
                    {activeItem.code_label} — {activeItem.title}
                  </h2>
                  <p className="text-sm text-slate-300 leading-relaxed">{activeItem.summary}</p>
                </div>

                {/* Quadro Comparativo Lado a Lado (Original vs Emenda / Proposta) */}
                <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-5 space-y-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#C6A23D]">
                    <FileDiff className="h-4 w-4" />
                    Comparação Técnica para Votação (Original vs. Texto / Emenda Proposta)
                  </div>

                  {!activeItem.original_text && !activeItem.proposed_text ? (
                    <p className="text-sm text-slate-400">
                      Nenhum comparativo textual detalhado anexado a esta matéria; consulte o resumo executivo acima e os pareceres abaixo.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="rounded-xl border border-slate-800 bg-[#060B16] p-4 space-y-2">
                          <div className="text-[11px] font-bold uppercase text-red-400">
                            Texto Original / Anterior
                          </div>
                          <p className="text-sm text-slate-300 whitespace-pre-wrap leading-relaxed">
                            {activeItem.original_text || "— (Dispositivo novo)"}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#176B52]/50 bg-[#060B16] p-4 space-y-2">
                          <div className="text-[11px] font-bold uppercase text-[#34D399]">
                            Redação Proposta / Sugestão de Emenda
                          </div>
                          <p className="text-sm text-white whitespace-pre-wrap leading-relaxed">
                            {activeItem.proposed_text || "—"}
                          </p>
                        </div>
                      </div>

                      {diffTokens.length > 0 && (
                        <div className="rounded-xl border border-slate-800 bg-[#060B16] p-4 space-y-1.5">
                          <div className="text-[11px] font-bold uppercase text-slate-400">
                            Alterações Destacadas (Riscado = Removido | Verde = Acrescido)
                          </div>
                          <div className="text-sm leading-relaxed">
                            {diffTokens.map((tk, idx) =>
                              tk.kind === "removed" ? (
                                <del key={idx} className="bg-red-900/50 text-red-300 px-0.5 rounded line-through">
                                  {tk.text}
                                </del>
                              ) : tk.kind === "added" ? (
                                <ins key={idx} className="bg-[#176B52]/40 text-[#34D399] px-0.5 rounded no-underline font-semibold">
                                  {tk.text}
                                </ins>
                              ) : (
                                <span key={idx}>{tk.text}</span>
                              )
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Pareceres das Comissões */}
                {activeItem.commission_opinions?.length > 0 && (
                  <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-5 space-y-3">
                    <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[#34D399]" /> Pareceres das Comissões Permanentes
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {activeItem.commission_opinions.map((op, i) => (
                        <div key={i} className="rounded-xl border border-slate-800 bg-[#060B16] p-3.5">
                          <div className="text-xs font-bold text-white">{op.commission}</div>
                          <div className="text-xs text-[#34D399] uppercase font-semibold mt-1">
                            Parecer: {op.status}
                          </div>
                          {op.summary && <p className="text-xs text-slate-400 mt-1">{op.summary}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-2xl border border-slate-800 bg-[#0D1628] p-10 text-center text-slate-400">
                Nenhuma matéria selecionada na Ordem do Dia.
              </div>
            )}
          </div>

          {/* Coluna Lateral Técnica: PIN Presencial, Cronômetro, Emendas, Incidentais e LOM/RI Ao Vivo */}
          <div className="xl:col-span-4 space-y-5 min-w-0">
            {data.livePresencePin && (
              <div className="rounded-2xl border-2 border-[#C6A23D]/70 bg-gradient-to-br from-[#0D1628] to-[#1A2438] p-4 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#FBBF24] flex items-center gap-1.5">
                  <KeyRound className="h-4 w-4" /> Autenticação Presencial · Celular / Tablet
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-300">Código ao vivo em Plenário:</div>
                    <div className="text-[11px] text-slate-400">
                      Acesse <strong>/plenario/votar</strong> para validar presença e voto.
                    </div>
                  </div>
                  <div className="font-mono text-2xl sm:text-3xl font-extrabold tracking-[0.2em] text-white bg-[#060B16] border border-[#C6A23D]/50 rounded-xl px-4 py-2 shrink-0">
                    {data.livePresencePin}
                  </div>
                </div>
              </div>
            )}

            {/* Mini Cronômetro Sincronizado */}
            <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-4 flex items-center justify-between">
              <div>
                <div className="text-[11px] uppercase text-slate-400 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#34D399]" /> Cronômetro de Mesa
                </div>
                <div className="text-xs font-semibold text-white mt-0.5 truncate max-w-[180px]">
                  {session.timer_label}
                </div>
              </div>
              <PlenaryCountdown
                durationSeconds={session.timer_duration_seconds}
                elapsedSeconds={session.timer_elapsed_seconds}
                isRunning={session.timer_running}
                startedAt={session.timer_started_at}
                size="lg"
              />
            </div>

            {/* Emendas / Vínculos ao Projeto Principal */}
            <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-[#C6A23D]" /> Emendas &amp; Matérias Correlatas
              </div>
              {relatedAmendments.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhuma emenda vinculada ao item em tela.</p>
              ) : (
                <div className="space-y-2">
                  {relatedAmendments.map((rel) => (
                    <div key={rel.id} className="rounded-lg border border-slate-800 bg-[#060B16] p-3">
                      <div className="text-xs font-bold text-white">{rel.code_label}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">{rel.title}</div>
                      <div className="text-[10px] text-[#34D399] uppercase mt-1">{rel.voting_status}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Fila de Requerimentos Incidentais & Ordem do Dia */}
            <div className="rounded-2xl border border-slate-700/80 bg-[#0D1628] p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-[#34D399]" /> Fila da Pauta &amp; Incidentais ({agendaItems.length})
              </div>
              {incidentalQueue.length > 0 && (
                <div className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/40 rounded-lg p-2">
                  {incidentalQueue.length} requerimento(s) incidental(is) em mesa (Preferência/Destaque/Verificação).
                </div>
              )}
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {agendaItems.map((it) => (
                  <div
                    key={it.id}
                    className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between ${
                      it.id === activeItem?.id
                        ? "border-[#34D399] bg-[#176B52]/20 text-white"
                        : "border-slate-800 bg-[#060B16] text-slate-300"
                    }`}
                  >
                    <span className="truncate font-medium">
                      #{it.order_index} · {it.code_label}
                    </span>
                    <span className="text-[10px] uppercase opacity-80 ml-2 shrink-0">{it.voting_status}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Atalho Regimental LOM / RI Projetado Ao Vivo */}
            <div className="rounded-2xl border border-[#176B52]/50 bg-[#0D1628] p-4 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-[#34D399] flex items-center gap-2">
                <BookOpen className="h-4 w-4" /> Norma LOM / RI Espelhada Ao Vivo
              </div>
              {projectedNormNode ? (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-white">
                    {projectedNormNode.code_label}
                    {projectedNormNode.heading ? ` — ${projectedNormNode.heading}` : ""}
                  </div>
                  <div className="bg-surface border border-line rounded-lg p-3.5 max-h-56 overflow-y-auto">
                    <NormMarkupRenderer
                      markup={projectedNormNode.consolidated_markup}
                      cleanText={projectedNormNode.clean_text}
                      mode="consolidated"
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Aguardando projeção de artigo pela Mesa Diretora (RI Art. 152 — Questão de Ordem).
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </PlenaryDisplayShell>
  );
}

export default function TelaoSuportePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#060B16]" />}>
      <TelaoSuporteContent />
    </Suspense>
  );
}
