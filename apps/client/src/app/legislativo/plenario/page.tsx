"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import {
  createPlenarySessionAction,
  listPlenarySessionsAction,
} from "../../../lib/actions/plenary";
import {
  PLENARY_SESSION_TYPE_LABELS,
  buildLegislatureTermPeriods,
  getQuorumThresholds,
  resolveChamberMesaRoles,
  validateExtraordinaryConvocation,
} from "../../../lib/legislative/plenary-rules";
import type {
  ChamberCouncilor,
  ChamberGovernanceContext,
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
} from "@gabinete360/ui";
import {
  ArrowLeft,
  CalendarClock,
  Crown,
  ExternalLink,
  Gavel,
  KeyRound,
  Lock,
  Monitor,
  Plus,
  Tv2,
  Users,
  Vote,
} from "lucide-react";

const STATUS_BADGE: Record<string, { label: string; variant: "neutral" | "green" | "amber" | "red" }> = {
  scheduled: { label: "Agendada", variant: "neutral" },
  open: { label: "Em Andamento", variant: "green" },
  in_voting: { label: "Em Votação", variant: "amber" },
  suspended: { label: "Suspensa", variant: "amber" },
  closed: { label: "Encerrada", variant: "neutral" },
};

export default function PlenarioHubPage() {
  const { organization } = useOrganization();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [context, setContext] = useState<ChamberGovernanceContext | null>(null);
  const [chamberSlug, setChamberSlug] = useState("");
  const [sessions, setSessions] = useState<PlenarySession[]>([]);
  const [councilors, setCouncilors] = useState<ChamberCouncilor[]>([]);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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
      setCouncilors(res.councilors ?? []);
    } finally {
      setLoading(false);
    }
  }, [organization?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
    }));
    setFormError(null);
    setIsCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setSaving(true);
    setFormError(null);
    setWarningMsg(null);
    try {
      const res = await createPlenarySessionAction(organization.id, {
        sessionType: form.sessionType,
        sessionNumber: Number(form.sessionNumber) || 1,
        sessionYear: Number(form.sessionYear) || new Date().getFullYear(),
        title: form.title,
        scheduledFor: new Date(form.scheduledFor).toISOString(),
        convocationNoticeDate:
          form.sessionType === "extraordinaria" ? form.convocationNoticeDate : undefined,
        convocationSource: form.convocationSource,
        convocationMeetingLimit:
          form.sessionType === "extraordinaria" ? Number(form.convocationMeetingLimit) || 6 : undefined,
        includeVice2: form.includeVice2,
        targetBiennium: form.targetBiennium,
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
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/legislativo">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1.5" /> Legislativo
            </Button>
          </Link>
          <Link href={`/painel/${chamberSlug}/principal`} target="_blank" rel="noopener noreferrer">
            <Button variant="secondary" size="sm">
              <Tv2 className="h-4 w-4 mr-1.5" /> Telão Principal
            </Button>
          </Link>
          <Link href={`/painel/${chamberSlug}/suporte`} target="_blank" rel="noopener noreferrer">
            <Button variant="secondary" size="sm">
              <Monitor className="h-4 w-4 mr-1.5" /> Telão Suporte
            </Button>
          </Link>
          <Link href="/plenario/votar">
            <Button variant="secondary" size="sm">
              <Vote className="h-4 w-4 mr-1.5" /> Terminal de Voto
            </Button>
          </Link>
          <Link href="/legislativo/livros">
            <Button variant="secondary" size="sm">
              Livros & Atas
            </Button>
          </Link>
          {canControl && context?.has_chamber && (
            <Button variant="primary" size="sm" onClick={() => handleOpenCreate("ordinaria")}>
              <Plus className="h-4 w-4 mr-1.5" /> Nova Sessão
            </Button>
          )}
        </div>
      }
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
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Gavel className="h-4 w-4 text-[#176B52]" />
                    Sessões Plenárias ({sessions.length})
                  </CardTitle>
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
                {sessions.length === 0 ? (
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
                          <Link href={`/painel/${chamberSlug}/principal?sessionId=${s.id}&token=${s.display_access_token}`} target="_blank" rel="noopener noreferrer">
                            <Button variant="ghost" size="sm">
                              <Tv2 className="h-3.5 w-3.5 mr-1" /> Telão Principal
                              <ExternalLink className="h-3 w-3 ml-1 opacity-60" />
                            </Button>
                          </Link>
                          <Link href={`/painel/${chamberSlug}/suporte?sessionId=${s.id}&token=${s.display_access_token}`} target="_blank" rel="noopener noreferrer">
                            <Button variant="ghost" size="sm">
                              <Monitor className="h-3.5 w-3.5 mr-1" /> Telão Suporte
                              <ExternalLink className="h-3 w-3 ml-1 opacity-60" />
                            </Button>
                          </Link>
                          <Link href={`/plenario/votar?sessionId=${s.id}`}>
                            <Button variant="secondary" size="sm">
                              <Vote className="h-3.5 w-3.5 mr-1" /> Votar
                            </Button>
                          </Link>
                          {canControl && (
                            <Link href={`/legislativo/plenario/${s.id}/mesa`}>
                              <Button variant="primary" size="sm">
                                <Gavel className="h-3.5 w-3.5 mr-1" /> Conduzir Mesa
                              </Button>
                            </Link>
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
    </ClientShell>
  );
}
