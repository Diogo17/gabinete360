"use client";

import React, { useState } from "react";
import type { PlenaryDisplayPayload } from "./use-plenary-display";
import {
  PLENARY_SESSION_TYPE_LABELS,
  getQuorumThresholds,
} from "../../lib/legislative/plenary-rules";
import { KeyRound, Landmark, Lock, ShieldAlert, Users } from "lucide-react";

const PHASE_LABELS: Record<string, string> = {
  pequeno_expediente: "Pequeno Expediente",
  ordem_do_dia: "Ordem do Dia",
  grande_expediente: "Grande Expediente",
  eleicao_mesa: "Eleição da Mesa Diretora",
  encerramento: "Encerramento",
};

const STATUS_DISPLAY: Record<string, { label: string; badgeClass: string }> = {
  scheduled: { label: "AGENDADA", badgeClass: "bg-slate-700 text-slate-100" },
  open: { label: "EM ANDAMENTO", badgeClass: "bg-[#176B52] text-white" },
  in_voting: { label: "EM VOTAÇÃO", badgeClass: "bg-[#D97706] text-white animate-pulse" },
  suspended: { label: "SUSPENSA", badgeClass: "bg-amber-900/70 text-amber-200" },
  closed: { label: "ENCERRADA", badgeClass: "bg-slate-800 text-slate-300" },
};

interface PlenaryDisplayShellProps {
  variant: "principal" | "suporte";
  loading: boolean;
  data: PlenaryDisplayPayload | null;
  nowClock: string;
  onSubmitPin: (pin: string) => Promise<void>;
  fullBleed?: boolean;
  children: React.ReactNode;
}

export function PlenaryDisplayShell({
  variant,
  loading,
  data,
  nowClock,
  onSubmitPin,
  fullBleed = false,
  children,
}: PlenaryDisplayShellProps) {
  const [pinInput, setPinInput] = useState("");

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[#060B16] text-white flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="text-xl font-bold tracking-wide">Câmara Municipal Digital</div>
          <div className="text-sm text-slate-400">Sincronizando painéis do Plenário...</div>
        </div>
      </div>
    );
  }

  if (data?.requiresToken) {
    return (
      <div className="min-h-screen bg-[#060B16] text-white flex items-center justify-center p-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSubmitPin(pinInput);
          }}
          className="w-full max-w-md rounded-2xl border border-slate-700/70 bg-[#0D1628] p-7 space-y-5 shadow-2xl"
        >
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-[#176B52]/20 border border-[#176B52]/50 flex items-center justify-center">
              <KeyRound className="h-5 w-5 text-[#34D399]" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">
                Parear {variant === "principal" ? "Telão Principal" : "Telão de Suporte"}
              </h1>
              <p className="text-xs text-slate-300">{data.chamber?.name || "Câmara Municipal"}</p>
            </div>
          </div>

          {data.error && (
            <div className="text-xs rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200 p-3">
              {data.error}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">
              PIN da Sessão ou Token de Exibição
            </label>
            <input
              type="text"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Ex.: 482910"
              className="w-full rounded-xl bg-[#060B16] border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#176B52]"
              required
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-[#176B52] hover:bg-[#1E8264] py-2.5 text-sm font-semibold text-white transition"
          >
            Conectar ao Plenário Ao Vivo
          </button>
        </form>
      </div>
    );
  }

  if (data?.noSessionYet || !data?.session) {
    return (
      <div className="min-h-screen bg-[#060B16] text-white flex items-center justify-center p-8 text-center">
        <div className="space-y-4 max-w-xl">
          <Landmark className="h-14 w-14 text-[#C6A23D] mx-auto" />
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            {data?.chamber?.name || "Câmara Municipal Digital"}
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
            Nenhuma sessão plenária agendada ou aberta no momento. Assim que a Mesa Diretora iniciar uma sessão, este telão será sincronizado automaticamente.
          </p>
        </div>
      </div>
    );
  }

  if (data.secretSessionLock) {
    return (
      <div className="min-h-screen bg-[#09080E] text-white flex flex-col justify-between p-8">
        <div className="flex items-center justify-between border-b border-red-900/50 pb-4">
          <div className="flex items-center gap-3">
            <Landmark className="h-7 w-7 text-[#C6A23D]" />
            <div>
              <div className="text-lg font-bold">{data.chamber?.name}</div>
              <div className="text-xs text-slate-400">{data.session.title}</div>
            </div>
          </div>
          <div className="font-mono text-2xl font-bold text-slate-200">{nowClock}</div>
        </div>

        <div className="my-auto text-center space-y-5 max-w-2xl mx-auto">
          <div className="h-24 w-24 rounded-full bg-red-600/20 border-2 border-red-500 flex items-center justify-center mx-auto">
            <Lock className="h-12 w-12 text-red-400" />
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-red-400">
            SESSÃO SECRETA EM CURSO
          </h1>
          <p className="text-lg text-slate-300">
            Transmissão pública, galerias e consulta externa suspensas temporariamente nos termos do{" "}
            <strong>{data.governanceConfig?.ri_citation_label || "Regimento Interno"}</strong>.
          </p>
        </div>

        <div className="text-center text-xs text-slate-500">
          Painel Público Automático · Gabinete360 Câmara Digital
        </div>
      </div>
    );
  }

  if (fullBleed) {
    return <div className="min-h-screen bg-[#111318] text-white">{children}</div>;
  }

  const sess = data.session;
  const totalSeats = data.legislature?.total_seats || 15;
  const thresholds = getQuorumThresholds(totalSeats);
  const attendance = data.attendance ?? [];
  const presentCount = attendance.filter((a) => a.status === "presente").length;
  const statusMeta = STATUS_DISPLAY[sess.status] ?? {
    label: sess.status.toUpperCase(),
    badgeClass: "bg-slate-700 text-white",
  };

  return (
    <div className="min-h-screen bg-[#060B16] text-white flex flex-col justify-between">
      {/* Cabeçalho Institucional 16:9 */}
      <header className="border-b border-slate-800 bg-[#0A1122] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-[#176B52] to-[#0D3F31] border border-[#34D399]/30 flex items-center justify-center shrink-0">
            <Landmark className="h-6 w-6 text-[#C6A23D]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#C6A23D]">
                {variant === "principal" ? "TELÃO PRINCIPAL · PLENÁRIO" : "TELÃO DE SUPORTE · BANCADA"}
              </span>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusMeta.badgeClass}`}>
                {statusMeta.label}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-800 text-slate-200 border border-slate-700">
                {PHASE_LABELS[sess.current_phase] || sess.current_phase}
              </span>
            </div>
            <h1 className="text-lg sm:text-2xl xl:text-3xl font-extrabold tracking-tight text-white truncate">
              {data.chamber?.name} — {sess.title}
            </h1>
            <div className="text-xs text-slate-300">
              {PLENARY_SESSION_TYPE_LABELS[sess.session_type]} nº {sess.session_number}/{sess.session_year} ·{" "}
              {data.legislature?.name || "Legislatura 2025–2028"}
            </div>
          </div>
        </div>

        {/* Bloco PIN Presencial + Quórum + Relógio */}
        <div className="flex flex-wrap items-center gap-3 sm:gap-5 shrink-0">
          {data.livePresencePin && (
            <div className="rounded-xl border border-[#C6A23D]/60 bg-[#C6A23D]/15 px-3.5 py-2 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-200">
                PIN PRESENCIAL PLENÁRIO
              </div>
              <div className="font-mono text-xl sm:text-2xl font-extrabold tracking-[0.18em] text-white">
                {data.livePresencePin}
              </div>
            </div>
          )}
          <div className="rounded-xl border border-slate-700/80 bg-[#060B16] px-4 py-2 text-right">
            <div className="text-[11px] text-slate-300 flex items-center justify-end gap-1.5">
              <Users className="h-3.5 w-3.5 text-[#34D399]" />
              QUÓRUM EM PLENÁRIO
            </div>
            <div className="text-xl font-extrabold text-white">
              {presentCount} <span className="text-slate-300 text-sm font-normal">/ {totalSeats}</span>
            </div>
            <div className="text-[10px] text-slate-300">
              1/3 ({thresholds.oneThird}) · Abs ({thresholds.absoluteMajority}) · 2/3 ({thresholds.twoThirds})
            </div>
          </div>
          <div className="text-right">
            <div className="font-mono text-2xl sm:text-3xl font-extrabold text-[#34D399] leading-none">
              {nowClock}
            </div>
            <div className="text-[11px] text-slate-300 mt-1">
              {data.serverNowIso
                ? new Date(data.serverNowIso).toLocaleDateString("pt-BR")
                : new Date().toLocaleDateString("pt-BR")}
            </div>
          </div>
        </div>
      </header>

      {/* Conteúdo Dinâmico */}
      <main className="flex-1 p-6">{children}</main>

      {/* Rodapé Regimental */}
      <footer className="border-t border-slate-800/80 bg-[#0A1122] px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5 text-[#C6A23D]" />
          {data.governanceConfig?.lom_citation_label || "Lei Orgânica Municipal"} &amp;{" "}
          {data.governanceConfig?.ri_citation_label || "Regimento Interno"} — {data.chamber?.name}
        </span>
        <span>Sincronização Realtime · Modo atual: {sess.display_mode.toUpperCase()}</span>
      </footer>
    </div>
  );
}
