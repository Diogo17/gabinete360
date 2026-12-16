import type {
  ChamberCouncilor,
  ChamberGovernanceConfig,
  ChamberMesaRole,
  ChamberMesaRoleConfig,
  PlenaryAgendaItemKind,
  PlenarySessionType,
  PlenarySpeechKind,
  QuorumRule,
} from "@gabinete360/types";

export const PLENARY_SESSION_TYPE_LABELS: Record<PlenarySessionType, string> = {
  ordinaria: "Sessão Ordinária",
  extraordinaria: "Sessão Extraordinária",
  solene: "Sessão Solene",
  preparatoria_posse: "Sessão Preparatória & Posse",
  eleicao_mesa: "Eleição da Mesa Diretora",
  secreta: "Sessão Secreta",
};

export const PLENARY_AGENDA_KIND_LABELS: Record<PlenaryAgendaItemKind, string> = {
  propositura: "Propositura Principal",
  emenda: "Emenda",
  substitutivo: "Substitutivo Integral",
  requerimento_incidental: "Requerimento Incidental",
  veto: "Veto do Executivo",
  redacao_final: "Redação Final",
  ata: "Ata de Sessão Anterior",
  eleicao_cargo: "Eleição de Cargo da Mesa",
};

export const PLENARY_SPEECH_PRESETS: Record<
  PlenarySpeechKind,
  { label: string; seconds: number; basis: string }
> = {
  grande_expediente: {
    label: "Grande Expediente (5 + 3 min)",
    seconds: 480,
    basis: "RI Art. 40 (Resolução nº 5/2022)",
  },
  questao_de_ordem: {
    label: "Questão de Ordem (5 min)",
    seconds: 300,
    basis: "RI Art. 152",
  },
  discussao_geral: {
    label: "Discussão Geral (10 min)",
    seconds: 600,
    basis: "RI Arts. 220–221",
  },
  discussao_especial: {
    label: "Discussão PELOM / Orçamento / Veto (20 min)",
    seconds: 1200,
    basis: "RI Arts. 191 e 207",
  },
  aparte: {
    label: "Aparte (3 min)",
    seconds: 180,
    basis: "RI Art. 221",
  },
  explicacao_pessoal: {
    label: "Explicação Pessoal (5 min)",
    seconds: 300,
    basis: "RI Art. 42",
  },
};

export const MESA_ROLE_LABELS: Record<ChamberMesaRole, string> = {
  presidente: "Presidente da Câmara",
  vice_presidente_1: "1º Vice-Presidente",
  vice_presidente_2: "2º Vice-Presidente",
  secretario_1: "1º Secretário",
  secretario_2: "2º Secretário",
  secretario_3: "3º Secretário",
  tesoureiro: "Tesoureiro(a)",
  procurador_mesa: "Procurador(a) da Mesa",
};

export const ALL_MESA_ROLE_OPTIONS: Array<{ key: ChamberMesaRole; defaultLabel: string; required?: boolean }> = [
  { key: "presidente", defaultLabel: "Presidente da Câmara", required: true },
  { key: "vice_presidente_1", defaultLabel: "1º Vice-Presidente" },
  { key: "vice_presidente_2", defaultLabel: "2º Vice-Presidente" },
  { key: "secretario_1", defaultLabel: "1º Secretário" },
  { key: "secretario_2", defaultLabel: "2º Secretário" },
  { key: "secretario_3", defaultLabel: "3º Secretário" },
  { key: "tesoureiro", defaultLabel: "Tesoureiro(a)" },
  { key: "procurador_mesa", defaultLabel: "Procurador(a) da Mesa" },
];

export const DEFAULT_MESA_ROLES_CONFIG: ChamberMesaRoleConfig[] = [
  { key: "presidente", label: "Presidente da Câmara", active: true, sort_order: 1, required: true },
  { key: "vice_presidente_1", label: "1º Vice-Presidente", active: true, sort_order: 2 },
  { key: "vice_presidente_2", label: "2º Vice-Presidente", active: true, sort_order: 3 },
  { key: "secretario_1", label: "1º Secretário", active: true, sort_order: 4 },
  { key: "secretario_2", label: "2º Secretário", active: true, sort_order: 5 },
];

/**
 * Resolve lista ordenada de cargos ativos da Mesa Diretora a partir da configuração da Câmara.
 */
export function resolveChamberMesaRoles(
  config?: ChamberGovernanceConfig | null,
  includeVice2Override?: boolean
): ChamberMesaRoleConfig[] {
  const base: ChamberMesaRoleConfig[] =
    Array.isArray(config?.mesa_roles_config) && config.mesa_roles_config.length > 0
      ? [...config.mesa_roles_config]
      : [...DEFAULT_MESA_ROLES_CONFIG];

  const sorted = base
    .filter((r) => Boolean(r?.key))
    .sort((a, b) => Number(a.sort_order ?? 99) - Number(b.sort_order ?? 99));

  return sorted.filter((r) => {
    if (r.key === "presidente") return true;
    if (r.key === "vice_presidente_2" && typeof includeVice2Override === "boolean") {
      return includeVice2Override;
    }
    return r.active !== false;
  });
}

export function getMesaRoleLabel(
  role: ChamberMesaRole | string,
  config?: ChamberGovernanceConfig | null
): string {
  const custom = config?.mesa_roles_config?.find((r) => r.key === role)?.label;
  if (custom && custom.trim()) return custom;
  return MESA_ROLE_LABELS[role as ChamberMesaRole] || role;
}

export function buildLegislatureTermPeriods(
  startsOn?: string | null,
  endsOn?: string | null,
  termYears: 1 | 2 = 2
): string[] {
  const startYear = Number((startsOn || "2025-01-01").slice(0, 4)) || 2025;
  const endYear = Number((endsOn || "2028-12-31").slice(0, 4)) || startYear + 3;
  const step = termYears === 1 ? 1 : 2;
  const periods: string[] = [];
  for (let y = startYear; y <= endYear; y += step) {
    if (step === 1) {
      periods.push(String(y));
    } else {
      const to = Math.min(endYear, y + step - 1);
      periods.push(to === y ? String(y) : `${y}-${to}`);
    }
  }
  return periods.length > 0 ? periods : ["2025-2026", "2027-2028"];
}

export function parseTermPeriodBounds(period: string): { startsOn: string; endsOn: string } {
  const trimmed = (period || "").trim();
  const pairMatch = trimmed.match(/^(\d{4})\s*[-/]\s*(\d{4})$/);
  if (pairMatch) {
    return { startsOn: `${pairMatch[1]}-01-01`, endsOn: `${pairMatch[2]}-12-31` };
  }
  const singleMatch = trimmed.match(/^(\d{4})$/);
  if (singleMatch) {
    return { startsOn: `${singleMatch[1]}-01-01`, endsOn: `${singleMatch[1]}-12-31` };
  }
  const yr = new Date().getFullYear();
  return { startsOn: `${yr}-01-01`, endsOn: `${yr + 1}-12-31` };
}

export function formatDynamicQuorumLabel(rule: QuorumRule | null | undefined, totalSeats = 15): string {
  const t = getQuorumThresholds(totalSeats);
  if (rule === "dois_tercos") {
    return `2/3 dos Membros (${t.twoThirds} votos)`;
  }
  if (rule === "maioria_absoluta") {
    return `Maioria Absoluta (${t.absoluteMajority} votos)`;
  }
  return "Maioria Simples";
}

export interface QuorumThresholds {
  totalSeats: number;
  oneThird: number;
  absoluteMajority: number;
  twoThirds: number;
}

export function getQuorumThresholds(totalSeats = 15): QuorumThresholds {
  const seats = Math.max(1, totalSeats);
  return {
    totalSeats: seats,
    oneThird: Math.ceil(seats / 3),
    absoluteMajority: Math.floor(seats / 2) + 1,
    twoThirds: Math.ceil((seats * 2) / 3),
  };
}

export interface VoteOutcomeEvaluation {
  outcome: "approved" | "rejected" | "awaiting_tiebreak";
  requiredVotes: number;
  summary: string;
}

export function evaluatePlenaryVoteOutcome(params: {
  quorumRule: QuorumRule;
  totalSeats?: number;
  presentCount: number;
  yesCount: number;
  noCount: number;
  abstainCount: number;
  presidentCastTiebreak?: boolean;
}): VoteOutcomeEvaluation {
  const { totalSeats = 15, presentCount, yesCount, noCount, quorumRule, presidentCastTiebreak } = params;
  const t = getQuorumThresholds(totalSeats);

  if (quorumRule === "dois_tercos") {
    const approved = yesCount >= t.twoThirds;
    return {
      outcome: approved ? "approved" : "rejected",
      requiredVotes: t.twoThirds,
      summary: approved
        ? `Aprovado por quórum qualificado de 2/3 (${yesCount} de ${t.twoThirds} exigidos).`
        : `Rejeitado por não atingir 2/3 dos membros (${yesCount} de ${t.twoThirds} exigidos).`,
    };
  }

  if (quorumRule === "maioria_absoluta") {
    const approved = yesCount >= t.absoluteMajority;
    return {
      outcome: approved ? "approved" : "rejected",
      requiredVotes: t.absoluteMajority,
      summary: approved
        ? `Aprovado por Maioria Absoluta (${yesCount} de ${t.absoluteMajority} votos exigidos).`
        : `Rejeitado por não alcançar Maioria Absoluta (${yesCount} de ${t.absoluteMajority} exigidos).`,
    };
  }

  // Maioria simples exige quórum deliberativo de maioria absoluta presente (8 de 15)
  if (presentCount < t.absoluteMajority) {
    return {
      outcome: "rejected",
      requiredVotes: t.absoluteMajority,
      summary: `Sem quórum deliberativo em Plenário (${presentCount} de ${t.absoluteMajority} presentes exigidos — RI Art. 224).`,
    };
  }

  if (yesCount === noCount) {
    if (!presidentCastTiebreak) {
      return {
        outcome: "awaiting_tiebreak",
        requiredVotes: noCount + 1,
        summary: `Empate em ${yesCount} x ${noCount}. Aguardando voto de qualidade (desempate) da Presidência — RI Art. 86 e Art. 228.`,
      };
    }
    return {
      outcome: "rejected",
      requiredVotes: noCount + 1,
      summary: `Empate mantido em ${yesCount} x ${noCount}. Proposição rejeitada por ausência de maioria favorável.`,
    };
  }

  const approved = yesCount > noCount;
  return {
    outcome: approved ? "approved" : "rejected",
    requiredVotes: noCount + 1,
    summary: approved
      ? `Aprovado por Maioria Simples (${yesCount} SIM x ${noCount} NÃO).`
      : `Rejeitado por Maioria Simples (${yesCount} SIM x ${noCount} NÃO).`,
  };
}

/**
 * Valida antecedência mínima de 5 dias para Sessão Extraordinária (LOM Art. 21 § 3º / RI Art. 24).
 */
export function validateExtraordinaryConvocation(noticeDate?: string | null, scheduledFor?: string | null) {
  if (!noticeDate || !scheduledFor) {
    return {
      isTimely: false,
      daysNotice: 0,
      warning: "Informe a data do edital/convocação para validar o prazo de 5 dias (LOM Art. 21 § 3º / RI Art. 24).",
    };
  }
  const noticeMs = new Date(`${noticeDate}T00:00:00`).getTime();
  const sessDateStr = scheduledFor.slice(0, 10);
  const sessMs = new Date(`${sessDateStr}T00:00:00`).getTime();
  const diffDays = Math.round((sessMs - noticeMs) / (1000 * 60 * 60 * 24));
  if (diffDays < 5) {
    return {
      isTimely: false,
      daysNotice: diffDays,
      warning: `Atenção regimental: intervalo entre convocação (${noticeDate}) e sessão (${sessDateStr}) é de ${diffDays} dia(s), inferior aos 5 dias previstos na LOM Art. 21 § 3º e RI Art. 24.`,
    };
  }
  return {
    isTimely: true,
    daysNotice: diffDays,
    warning: null,
  };
}

/**
 * Desempate automático por maior idade no 2º Escrutínio da Mesa Diretora (RI Art. 8º § 2º).
 */
export function resolveMesaAgeTiebreak(
  tiedCandidates: Array<{ councilorId: string; birthDate?: string | null; parliamentaryName: string }>
) {
  const sorted = [...tiedCandidates].sort((a, b) => {
    const ba = a.birthDate ? new Date(`${a.birthDate}T00:00:00`).getTime() : Number.MAX_SAFE_INTEGER;
    const bb = b.birthDate ? new Date(`${b.birthDate}T00:00:00`).getTime() : Number.MAX_SAFE_INTEGER;
    if (ba !== bb) return ba - bb; // Menor data de nascimento = mais idoso
    return a.parliamentaryName.localeCompare(b.parliamentaryName, "pt-BR");
  });
  return sorted[0] ?? null;
}

export function getCouncilorAge(birthDate?: string | null, refDate = new Date()): number | null {
  if (!birthDate) return null;
  const dob = new Date(`${birthDate}T00:00:00`);
  if (Number.isNaN(dob.getTime())) return null;
  let age = refDate.getFullYear() - dob.getFullYear();
  const m = refDate.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && refDate.getDate() < dob.getDate())) age -= 1;
  return age;
}

export function sortCouncilorsForSeats(councilors: ChamberCouncilor[]): ChamberCouncilor[] {
  return [...councilors].sort((a, b) => {
    const sa = a.seat_number ?? 999;
    const sb = b.seat_number ?? 999;
    if (sa !== sb) return sa - sb;
    return a.parliamentary_name.localeCompare(b.parliamentary_name, "pt-BR");
  });
}
