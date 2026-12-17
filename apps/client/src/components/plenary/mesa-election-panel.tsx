"use client";

import React, { useMemo, useState } from "react";
import {
  advanceMesaSecondRoundAction,
  consolidateMesaWinnerAction,
  controlPlenaryVotingAction,
  registerMesaCandidateAction,
  removeMesaCandidateAction,
  updateElectionPrePosseAction,
} from "../../lib/actions/plenary";
import {
  MESA_ROLE_LABELS,
  getCouncilorAge,
  getMesaRoleLabel,
  resolveChamberMesaRoles,
} from "../../lib/legislative/plenary-rules";
import type {
  ChamberCouncilor,
  ChamberGovernanceConfig,
  ChamberMesaRole,
  ChamberMesaTerm,
  PlenaryAgendaItem,
  PlenaryElectionConfig,
  PlenaryMesaCandidate,
  PlenarySession,
} from "@gabinete360/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  NoticeBanner,
  Select,
} from "@gabinete360/ui";
import {
  CheckCircle2,
  Crown,
  FileCheck2,
  Lock,
  Printer,
  Trash2,
  UserPlus,
} from "lucide-react";

interface MesaElectionPanelProps {
  session: PlenarySession;
  chamberName: string;
  governanceConfig?: ChamberGovernanceConfig | null;
  councilors: ChamberCouncilor[];
  agendaItems: PlenaryAgendaItem[];
  candidates: PlenaryMesaCandidate[];
  mesaTerms: ChamberMesaTerm[];
  onRefresh: () => Promise<void>;
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function MesaElectionPanel({
  session,
  chamberName,
  governanceConfig,
  councilors,
  agendaItems,
  candidates,
  mesaTerms,
  onRefresh,
}: MesaElectionPanelProps) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cfg: PlenaryElectionConfig = session.election_config || {};
  const includeVice2 = cfg.include_vice_2 ?? true;
  const targetBiennium = cfg.target_biennium || "2027-2028";
  const preChecks = cfg.pre_posse_checks || {};

  const resolvedRoles = useMemo(
    () => resolveChamberMesaRoles(governanceConfig, cfg.include_vice_2),
    [governanceConfig, cfg.include_vice_2]
  );

  const rolesList: ChamberMesaRole[] = useMemo(() => {
    if (Array.isArray(cfg.enabled_roles) && cfg.enabled_roles.length > 0) {
      return cfg.enabled_roles;
    }
    return resolvedRoles.map((r) => r.key);
  }, [cfg.enabled_roles, resolvedRoles]);

  const roleLabel = (r: ChamberMesaRole) => getMesaRoleLabel(r, governanceConfig);
  const findAgendaForRole = (r: ChamberMesaRole) => {
    const customLabel = roleLabel(r);
    const stdLabel = MESA_ROLE_LABELS[r];
    return agendaItems.filter(
      (a) =>
        a.item_kind === "eleicao_cargo" &&
        (a.code_label.includes(customLabel) || a.code_label.includes(stdLabel))
    );
  };

  const [selectedRole, setSelectedRole] = useState<ChamberMesaRole>("presidente");
  const [selectedCouncilorId, setSelectedCouncilorId] = useState<string>(councilors[0]?.id ?? "");

  const councilorMap = useMemo(
    () => new Map(councilors.map((c) => [c.id, c])),
    [councilors]
  );

  const handleToggleIncludeVice2 = async (val: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await updateElectionPrePosseAction(session.id, { includeVice2: val });
      if (!res.success) setError(res.error || "Erro ao atualizar configuração da Mesa.");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCheck = async (
    councilorId: string,
    field: "diploma_ok" | "assets_declared" | "party_leader_indicated" | "oath_taken",
    value: boolean
  ) => {
    setBusy(true);
    setError(null);
    try {
      const res = await updateElectionPrePosseAction(session.id, {
        councilorId,
        checkPatch: { [field]: value },
      });
      if (!res.success) setError(res.error || "Erro ao salvar conferência pré-posse.");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAddCandidate = async () => {
    if (!selectedCouncilorId) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await registerMesaCandidateAction(session.id, {
        mesaRole: selectedRole,
        councilorId: selectedCouncilorId,
      });
      if (!res.success) {
        setError(res.error || "Não foi possível registrar candidatura.");
        return;
      }
      if (res.warning) {
        setFeedback(res.warning);
      } else {
        setFeedback(`Candidatura registrada para ${MESA_ROLE_LABELS[selectedRole]}.`);
      }
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveCandidate = async (candidateId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await removeMesaCandidateAction(candidateId);
      if (!res.success) setError(res.error || "Erro ao remover candidatura.");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenVotingForRole = async (role: ChamberMesaRole) => {
    const label = roleLabel(role);
    const itemsForRole = findAgendaForRole(role);
    const activeItem = itemsForRole[itemsForRole.length - 1];
    if (!activeItem) {
      setError(`Nenhum item de pauta encontrado para ${label}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await controlPlenaryVotingAction(activeItem.id, "open_voting");
      if (!res.success) setError(res.error || "Erro ao abrir votação secreta.");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleCloseVotingForRole = async (role: ChamberMesaRole) => {
    const itemsForRole = findAgendaForRole(role);
    const activeItem = itemsForRole[itemsForRole.length - 1];
    if (!activeItem) return;
    setBusy(true);
    setError(null);
    try {
      const res = await controlPlenaryVotingAction(activeItem.id, "close_voting");
      if (!res.success) {
        setError(res.error || "Erro ao apurar escrutínio.");
      } else if (res.summary) {
        setFeedback(res.summary);
      }
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSecondRound = async (role: ChamberMesaRole) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await advanceMesaSecondRoundAction(session.id, role);
      if (!res.success) {
        setError(res.error || "Erro ao abrir 2º Escrutínio.");
        return;
      }
      setFeedback(`2º Escrutínio aberto para ${roleLabel(role)} (Top 2 · Maioria Simples).`);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleConsolidateWinner = async (role: ChamberMesaRole) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await consolidateMesaWinnerAction(session.id, role);
      if (!res.success) {
        setError(res.error || "Erro ao gravar mandato na Mesa Diretora.");
        return;
      }
      setFeedback(`${roleLabel(role)} consolidado em chamber_mesa_terms (${targetBiennium})!`);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handlePrintDossier = () => {
    const win = window.open("", "_blank", "width=900,height=780");
    if (!win) return;

    const electedRows = rolesList
      .map((r) => {
        const winner = candidates.find((c) => c.mesa_role === r && c.is_winner);
        const cou = winner ? councilorMap.get(winner.councilor_id) : null;
        return `<tr>
          <td>${escapeHtml(roleLabel(r))}</td>
          <td>${escapeHtml(cou ? `${cou.parliamentary_name} (${cou.party || "S/P"})` : "Pendente de proclamação")}</td>
          <td>${winner ? `${winner.votes_received} voto(s)${winner.tiebreak_by_age ? " · Desempate por idade" : ""}` : "—"}</td>
        </tr>`;
      })
      .join("");

    const checkRows = councilors
      .map((c) => {
        const ch = preChecks[c.id] || {};
        return `<tr>
          <td>${c.seat_number ?? "—"}</td>
          <td>${escapeHtml(c.full_name)} (${escapeHtml(c.parliamentary_name)})</td>
          <td>${ch.diploma_ok ? "Conferido" : "Pendente"}</td>
          <td>${ch.assets_declared ? "Apresentada (LOM Art. 182)" : "Pendente"}</td>
          <td>${ch.oath_taken ? "Compromissado" : "Pendente"}</td>
        </tr>`;
      })
      .join("");

    win.document.write(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Dossiê Oficial — Eleição da Mesa Diretora (${escapeHtml(targetBiennium)})</title>
  <style>
    body { font-family: Georgia, serif; margin: 36px; color: #111827; line-height: 1.5; }
    h1, h2 { text-align: center; margin: 4px 0; }
    h1 { font-size: 18px; text-transform: uppercase; }
    h2 { font-size: 14px; font-weight: normal; color: #374151; }
    h3 { margin-top: 24px; font-size: 14px; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
    th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; }
    th { background: #f3f4f6; }
    .meta { margin-top: 12px; font-size: 12px; }
    .sign { margin-top: 42px; display: flex; justify-content: space-between; font-size: 12px; }
    .sign div { width: 44%; text-align: center; border-top: 1px solid #111827; padding-top: 6px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(chamberName)}</h1>
  <h2>Termo de Posse, Ata da Sessão Especial & Comunicação Oficial — Biênio ${escapeHtml(targetBiennium)}</h2>
  <p class="meta"><strong>Sessão:</strong> ${escapeHtml(session.title)} · <strong>Base Legal:</strong> ${escapeHtml(governanceConfig?.lom_citation_label || "Lei Orgânica Municipal")} · ${escapeHtml(governanceConfig?.ri_citation_label || "Regimento Interno")}</p>

  <h3>1. Resultado Consolidado da Eleição da Mesa Diretora</h3>
  <table>
    <thead><tr><th>Cargo</th><th>Vereador(a) Eleito(a)</th><th>Votação / Critério</th></tr></thead>
    <tbody>${electedRows}</tbody>
  </table>

  <h3>2. Checklist Documental Pré-Posse (Diploma, Declaração de Bens e Compromisso)</h3>
  <table>
    <thead><tr><th>Cad.</th><th>Vereador(a)</th><th>Diploma TRE</th><th>Declaração de Bens</th><th>Compromisso</th></tr></thead>
    <tbody>${checkRows}</tbody>
  </table>

  <h3>3. Minuta de Comunicação Oficial (Prefeito Municipal, Juiz Eleitoral & TCE-MG)</h3>
  <p style="font-size:12px;">Comunicamos oficialmente a composição eleita da Mesa Diretora da ${escapeHtml(chamberName)} para o biênio ${escapeHtml(targetBiennium)}, nos termos regimentais vigentes, após cumprimento da entrega de diplomas, declarações públicas de bens e escrutínio secreto nominal em urna eletrônica auditável.</p>

  <div class="sign">
    <div>Presidente da Mesa Diretora</div>
    <div>1º Secretário</div>
  </div>
  <script>window.print();</script>
</body>
</html>`);
    win.document.close();
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
      )}
      {feedback && (
        <NoticeBanner variant="info">
          <strong>Registro Eleitoral:</strong> {feedback}
        </NoticeBanner>
      )}

      {/* Configuração LOM Art. 29 vs RI Art. 76 + Impressão do Dossiê */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Crown className="h-4 w-4 text-[#C6A23D]" />
                Rito de Eleição da Mesa Diretora · Biênio {targetBiennium}
              </CardTitle>
              <p className="text-xs text-muted mt-1">
                {governanceConfig?.lom_citation_label || "Lei Orgânica Municipal"} e{" "}
                {governanceConfig?.ri_citation_label || "Regimento Interno"}: voto por escrutínio secreto cargo a cargo
                {governanceConfig?.allow_mesa_reelection
                  ? " (recondução permitida)."
                  : ", vedada reeleição imediata ao mesmo cargo."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs bg-surface-muted px-3 py-1.5 rounded-lg border border-line cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeVice2}
                  disabled={busy}
                  onChange={(e) => void handleToggleIncludeVice2(e.target.checked)}
                  className="accent-[#176B52]"
                />
                <span>Incluir 2º Vice-Presidente nesta eleição ({rolesList.length} cargos)</span>
              </label>
              <Button variant="secondary" size="sm" onClick={handlePrintDossier}>
                <Printer className="h-4 w-4 mr-1.5" /> Imprimir Ata / Termo / Ofício
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* Checklist Pré-Posse */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-[#176B52]" />
            Checklist Pré-Posse (RI Art. 4º–6º e LOM Art. 182)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {councilors.map((c) => {
            const ch = preChecks[c.id] || {};
            const age = getCouncilorAge(c.birth_date);
            return (
              <div
                key={c.id}
                className="flex flex-col md:flex-row md:items-center justify-between gap-2 rounded-lg border border-line p-2.5 text-xs bg-surface-muted/30"
              >
                <div>
                  <span className="font-semibold text-ink">
                    {c.seat_number ? `#${c.seat_number} · ` : ""}
                    {c.parliamentary_name}
                  </span>
                  <span className="text-muted ml-2">
                    ({c.party || "S/P"}
                    {age !== null ? ` · ${age} anos` : ""})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(ch.diploma_ok)}
                      disabled={busy}
                      onChange={(e) => void handleToggleCheck(c.id, "diploma_ok", e.target.checked)}
                      className="accent-[#176B52]"
                    />
                    <span>Diploma TRE</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(ch.assets_declared)}
                      disabled={busy}
                      onChange={(e) => void handleToggleCheck(c.id, "assets_declared", e.target.checked)}
                      className="accent-[#176B52]"
                    />
                    <span>Decl. de Bens</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(ch.party_leader_indicated)}
                      disabled={busy}
                      onChange={(e) =>
                        void handleToggleCheck(c.id, "party_leader_indicated", e.target.checked)
                      }
                      className="accent-[#176B52]"
                    />
                    <span>Líder Bancada</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(ch.oath_taken)}
                      disabled={busy}
                      onChange={(e) => void handleToggleCheck(c.id, "oath_taken", e.target.checked)}
                      className="accent-[#176B52]"
                    />
                    <span>Compromisso/Posse</span>
                  </label>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Registro de Candidaturas e Votação Cargo a Cargo */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[#176B52]" />
            Registrar Candidatura para Cargo da Mesa
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <Select
              label="Cargo da Mesa *"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as ChamberMesaRole)}
              options={rolesList.map((r) => ({ value: r, label: roleLabel(r) }))}
            />
            <Select
              label="Vereador Candidato *"
              value={selectedCouncilorId}
              onChange={(e) => setSelectedCouncilorId(e.target.value)}
            >
              <option value="">Selecione o vereador...</option>
              {councilors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parliamentary_name} ({c.party || "S/P"})
                </option>
              ))}
            </Select>
            <Button variant="primary" disabled={busy || !selectedCouncilorId} onClick={handleAddCandidate}>
              <UserPlus className="h-4 w-4 mr-1.5" /> Registrar Candidato
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Grade de Escrutínio Cargo a Cargo */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {rolesList.map((role) => {
          const label = roleLabel(role);
          const roleCandidates = candidates.filter((c) => c.mesa_role === role);
          const roleAgenda = findAgendaForRole(role).slice(-1)[0];
          const existingTerm = mesaTerms.find(
            (t) => t.biennium === targetBiennium && t.mesa_role === role
          );
          const winner = roleCandidates.find((c) => c.is_winner);
          const needsSecondRound =
            roleAgenda?.voting_status === "awaiting_tiebreak" &&
            !roleCandidates.some((c) => c.round_number === 2);

          return (
            <Card key={role}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm">{label}</CardTitle>
                  <div className="flex items-center gap-1.5">
                    {roleAgenda?.voting_status === "voting_open" && (
                      <Badge variant="amber">
                        <Lock className="h-3 w-3 mr-1" /> Urna Secreta Aberta
                      </Badge>
                    )}
                    {winner && (
                      <Badge variant="green">
                        <CheckCircle2 className="h-3 w-3 mr-1" /> Proclamado
                      </Badge>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {roleCandidates.length === 0 ? (
                  <p className="text-muted">Nenhum candidato registrado para este cargo ainda.</p>
                ) : (
                  <div className="space-y-2">
                    {roleCandidates.map((cand) => {
                      const cou = councilorMap.get(cand.councilor_id);
                      const age = getCouncilorAge(cou?.birth_date);
                      return (
                        <div
                          key={cand.id}
                          className={`rounded-lg border p-2.5 flex items-center justify-between gap-2 ${
                            cand.is_winner
                              ? "border-[#176B52] bg-[#176B52]/10"
                              : !cand.is_eligible
                                ? "border-red/40 bg-red/5"
                                : "border-line bg-surface-muted/30"
                          }`}
                        >
                          <div>
                            <div className="font-semibold text-ink flex items-center gap-1.5">
                              <span>
                                {cou?.parliamentary_name || "Vereador"} ({cou?.party || "S/P"})
                              </span>
                              <Badge variant="neutral">{cand.round_number}º Escrutínio</Badge>
                              {cand.is_winner && <Badge variant="green">Eleito</Badge>}
                              {cand.tiebreak_by_age && (
                                <Badge variant="amber">Critério Idade (RI Art. 8º § 2º)</Badge>
                              )}
                            </div>
                            <div className="text-[11px] text-muted mt-0.5">
                              {age !== null ? `${age} anos · ` : ""}
                              {roleAgenda?.voting_status === "voting_open"
                                ? "Apuração bloqueada durante votação secreta"
                                : `Votos apurados: ${cand.votes_received}`}
                            </div>
                            {!cand.is_eligible && cand.ineligibility_reason && (
                              <div className="text-[11px] text-red mt-1">{cand.ineligibility_reason}</div>
                            )}
                          </div>
                          {(!roleAgenda || roleAgenda.voting_status === "pending" || roleAgenda.voting_status === "in_discussion") && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleRemoveCandidate(cand.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red" />
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {roleAgenda?.result_notes && (
                  <div className="p-2 rounded bg-surface-muted border border-line text-[11px] text-ink">
                    {roleAgenda.result_notes}
                  </div>
                )}

                {existingTerm && (
                  <div className="text-[11px] text-[#34D399]">
                    Mandato consolidado em `chamber_mesa_terms`:{" "}
                    {councilorMap.get(existingTerm.councilor_id)?.parliamentary_name || "Definido"} ({existingTerm.status})
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t border-line">
                  {roleAgenda && roleAgenda.voting_status !== "voting_open" && !winner && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy || roleCandidates.length === 0}
                      onClick={() => void handleOpenVotingForRole(role)}
                    >
                      Abrir Escrutínio Secreto
                    </Button>
                  )}
                  {roleAgenda?.voting_status === "voting_open" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleCloseVotingForRole(role)}
                    >
                      Encerrar e Apurar Urna
                    </Button>
                  )}
                  {needsSecondRound && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleSecondRound(role)}
                    >
                      Abrir 2º Escrutínio (Top 2)
                    </Button>
                  )}
                  {winner && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleConsolidateWinner(role)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Consolidar na Mesa ({targetBiennium})
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
