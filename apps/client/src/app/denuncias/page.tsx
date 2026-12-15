"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import {
  Card,
  CardContent,
  Badge,
  Button,
  Modal,
  Input,
  Textarea,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import {
  Shield,
  Lock,
  Eye,
  Plus,
  UserPlus,
  History,
} from "lucide-react";

interface RestrictedPayload {
  category?: string;
  subject?: string;
  details?: string;
  reporter_name?: string | null;
  reporter_contact?: string | null;
}

interface RestrictedReportRow {
  id: string;
  protocol_code: string;
  intake_mode: "anonymous" | "identified";
  status: "received" | "triage" | "under_review" | "referred" | "closed";
  category: string;
  subject: string;
  created_at: string;
  is_unlocked: boolean;
  unlocked_payload: RestrictedPayload | null;
  expires_at?: string;
}

interface ReportGrantAuditRow {
  id: string;
  report_id: string;
  user_id: string;
  granted_by: string | null;
  purpose: string;
  granted_at: string;
  expires_at: string;
  revoked_at: string | null;
}

const REPORT_STATUS_LABELS: Record<RestrictedReportRow["status"], string> = {
  received: "Recebida",
  triage: "Triagem",
  under_review: "Sob Apuração",
  referred: "Encaminhada",
  closed: "Encerrada",
};

export default function DenunciasPage() {
  const { organization, isLoading: isOrgLoading } = useOrganization();
  const [reports, setReports] = useState<RestrictedReportRow[]>([]);
  const [grantsAudit, setGrantsAudit] = useState<ReportGrantAuditRow[]>([]);
  const [teamUsers, setTeamUsers] = useState<Array<{ userId: string; label: string }>>([]);
  const [canRequestUnlock, setCanRequestUnlock] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [busyReportId, setBusyReportId] = useState<string | null>(null);

  // Unlock modal
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  const [targetReport, setTargetReport] = useState<RestrictedReportRow | null>(null);
  const [justification, setJustification] = useState("");
  const [auditError, setAuditError] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);

  // Delegate modal
  const [delegateTarget, setDelegateTarget] = useState<RestrictedReportRow | null>(null);
  const [delegateUserId, setDelegateUserId] = useState("");
  const [delegatePurpose, setDelegatePurpose] = useState("");
  const [delegateError, setDelegateError] = useState("");
  const [delegateBusy, setDelegateBusy] = useState(false);

  // Create modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [intakeMode, setIntakeMode] = useState<"anonymous" | "identified">("anonymous");
  const [category, setCategory] = useState("irregularidade");
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [reporterName, setReporterName] = useState("");
  const [reporterContact, setReporterContact] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const loadReports = useCallback(async () => {
    if (isOrgLoading) return;
    if (!organization?.id) {
      setReports([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(
        `/api/reports?organizationId=${encodeURIComponent(organization.id)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data?.error || "Não foi possível consultar o cofre de denúncias.");
        setLoading(false);
        return;
      }

      setCanRequestUnlock(Boolean(data.canRegisterAndRequest));
      setReports(Array.isArray(data.reports) ? data.reports : []);
      setGrantsAudit(Array.isArray(data.grantsAudit) ? data.grantsAudit : []);

      if (data.canRegisterAndRequest) {
        const supabase = createClient();
        const { data: memRows } = await supabase
          .from("memberships")
          .select("user_id, role")
          .eq("organization_id", organization.id)
          .eq("status", "active");
        const uids = (memRows || []).map((m: any) => m.user_id).filter(Boolean);
        if (uids.length > 0) {
          const { data: profs } = await supabase
            .from("profiles")
            .select("user_id, display_name, institutional_role")
            .in("user_id", uids);
          const pMap = new Map((profs || []).map((p: any) => [p.user_id, p]));
          setTeamUsers(
            (memRows || []).map((m: any) => {
              const p = pMap.get(m.user_id);
              return {
                userId: m.user_id,
                label: `${p?.display_name || "Membro"} (${p?.institutional_role || m.role})`,
              };
            })
          );
        }
      }
    } catch {
      setLoadError("Erro de conexão com o cofre restrito de denúncias.");
    } finally {
      setLoading(false);
    }
  }, [organization?.id, isOrgLoading]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleRequestAccess = (report: RestrictedReportRow) => {
    setTargetReport(report);
    setJustification("");
    setAuditError("");
    setIsAuditModalOpen(true);
  };

  const handleConfirmAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !targetReport) return;
    if (!justification || justification.trim().length < 10) {
      setAuditError("A justificativa legal deve conter pelo menos 10 caracteres.");
      return;
    }

    setUnlockBusy(true);
    setAuditError("");
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(targetReport.id)}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organization.id,
          justification: justification.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        setAuditError(data?.error || "Não foi possível conceder acesso aos autos.");
        return;
      }

      setReports((prev) =>
        prev.map((item) =>
          item.id === targetReport.id
            ? {
                ...item,
                is_unlocked: true,
                unlocked_payload: (data.report.restricted_payload || null) as RestrictedPayload | null,
                expires_at: typeof data.expiresAt === "string" ? data.expiresAt : undefined,
              }
            : item
        )
      );
      setIsAuditModalOpen(false);
    } catch {
      setAuditError("Erro de comunicação ao registrar justificativa de auditoria.");
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleHideReport = async (report: RestrictedReportRow) => {
    if (!organization?.id) return;
    setReports((prev) =>
      prev.map((item) =>
        item.id === report.id
          ? { ...item, is_unlocked: false, unlocked_payload: null, expires_at: undefined }
          : item
      )
    );
    await fetch(
      `/api/reports/${encodeURIComponent(report.id)}/access?organizationId=${encodeURIComponent(organization.id)}`,
      { method: "DELETE" }
    ).catch(() => null);
  };

  const handleCreateReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!organization?.id) {
      setCreateError("Mandato ativo não identificado.");
      return;
    }

    setIsCreating(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organization.id,
          intakeMode,
          category,
          subject,
          details,
          ...(intakeMode === "identified"
            ? { reporterName, reporterContact }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        setCreateError(data?.error || "Falha ao protocolar denúncia sigilosa.");
        return;
      }

      if (canRequestUnlock) {
        setReports((prev) => [data.report as RestrictedReportRow, ...prev]);
      }
      setBannerMessage(
        `Denúncia protocolada no cofre restrito sob o código ${data.report.protocol_code}.`
      );
      setIsCreateModalOpen(false);
      setIntakeMode("anonymous");
      setCategory("irregularidade");
      setSubject("");
      setDetails("");
      setReporterName("");
      setReporterContact("");
    } catch {
      setCreateError("Erro de conexão ao registrar denúncia.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleStatusChange = async (
    rep: RestrictedReportRow,
    nextStatus: RestrictedReportRow["status"]
  ) => {
    if (!organization?.id || !canRequestUnlock) return;
    setBusyReportId(rep.id);
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(rep.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: organization.id, status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data?.error || "Não foi possível atualizar o status da denúncia.");
        return;
      }
      setReports((prev) =>
        prev.map((item) => (item.id === rep.id ? { ...item, status: nextStatus } : item))
      );
      setBannerMessage(`Status de ${rep.protocol_code} atualizado para ${REPORT_STATUS_LABELS[nextStatus]}.`);
    } finally {
      setBusyReportId(null);
    }
  };

  const handleDelegateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !delegateTarget) return;
    if (!delegateUserId) {
      setDelegateError("Selecione o integrante da equipe.");
      return;
    }
    if (delegatePurpose.trim().length < 10) {
      setDelegateError("Informe a finalidade legal (mínimo 10 caracteres).");
      return;
    }
    setDelegateBusy(true);
    setDelegateError("");
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(delegateTarget.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organization.id,
          targetUserId: delegateUserId,
          purpose: delegatePurpose.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDelegateError(data?.error || "Não foi possível delegar acesso temporário.");
        return;
      }
      setDelegateTarget(null);
      setDelegatePurpose("");
      setBannerMessage(`Acesso temporário de 2h concedido para apuração de ${delegateTarget.protocol_code}.`);
      await loadReports();
    } finally {
      setDelegateBusy(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Canal Restrito de Denúncias", current: true },
      ]}
      topbarActions={
        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded">
            <Lock className="h-3.5 w-3.5" /> Acesso Auditado
          </div>
          <Button
            variant="primary"
            size="sm"
            className="bg-red-700 hover:bg-red-800 border-red-700 text-white"
            onClick={() => setIsCreateModalOpen(true)}
          >
            <Plus className="h-4 w-4 mr-1" /> Registrar Denúncia
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Banner de Segurança Reforçada */}
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-900 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Shield className="h-5 w-5 text-red-600 mt-0.5 shrink-0" />
            <div>
              <strong className="block text-red-950 font-bold mb-0.5">
                DOMÍNIO SEGREDO DE JUSTIÇA &amp; PROTEÇÃO LGPD
              </strong>
              <span>
                As denúncias são segregadas dos atendimentos comuns (OP-05). A leitura dos autos exige
                concessão temporária em trilha auditável com IP, usuário e justificativa formalizada.
              </span>
            </div>
          </div>
          <Badge variant="red" className="self-start shrink-0">Área Restrita</Badge>
        </div>

        {bannerMessage && (
          <div className="p-3 rounded-lg border border-green/30 bg-mint/30 text-xs text-green flex items-center justify-between">
            <span>{bannerMessage}</span>
            <button type="button" onClick={() => setBannerMessage(null)} className="underline font-semibold cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        {/* Lista de Denúncias */}
        {loading ? (
          <div className="space-y-3">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        ) : loadError ? (
          <ErrorState
            title="Falha ao acessar cofre de denúncias"
            message={loadError}
            retryLabel="Tentar novamente"
            onRetry={loadReports}
          />
        ) : reports.length === 0 ? (
          <EmptyState
            title={
              canRequestUnlock
                ? "Nenhuma denúncia protocolada no cofre"
                : "Nenhum auto liberado para o seu perfil"
            }
            description={
              canRequestUnlock
                ? "Protocolos registrados no canal restrito aparecerão aqui criptografados aguardando justificativa para leitura."
                : "Por segurança institucional (OP-05), assessores visualizam apenas protocolos com concessão explícita e vigente da chefia."
            }
            actionLabel="Registrar Denúncia Sigilosa"
            onAction={() => setIsCreateModalOpen(true)}
          />
        ) : (
          <div className="space-y-3">
            {reports.map((rep) => {
              const isUnlocked = rep.is_unlocked && Boolean(rep.unlocked_payload);
              return (
                <Card key={rep.id} className="border-red-100 hover:border-red-300 transition-colors">
                  <CardContent className="p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-red-800 bg-red-100 px-2 py-0.5 rounded">
                          {rep.protocol_code}
                        </span>
                        <Badge variant={rep.intake_mode === "anonymous" ? "neutral" : "blue"}>
                          {rep.intake_mode === "anonymous" ? "Denunciante Anônimo" : "Identidade Protegida"}
                        </Badge>
                        <Badge variant="red" className="capitalize">
                          {rep.category}
                        </Badge>
                        <Badge variant="neutral">
                          {REPORT_STATUS_LABELS[rep.status] || rep.status}
                        </Badge>
                        <span className="text-[11px] text-muted">
                          Recebido em: {new Date(rep.created_at).toLocaleString("pt-BR")}
                        </span>
                      </div>

                      <div className="font-semibold text-ink text-sm">{rep.subject}</div>

                      <div className="text-xs text-muted">
                        {isUnlocked ? (
                          <div className="p-3 bg-mint/40 border border-green/30 rounded text-ink mt-2 space-y-1.5">
                            <div>
                              <strong>Autos Desbloqueados:</strong>{" "}
                              {rep.unlocked_payload?.details || "Sem detalhamento textual."}
                            </div>
                            {rep.intake_mode === "identified" &&
                              (rep.unlocked_payload?.reporter_name || rep.unlocked_payload?.reporter_contact) && (
                                <div className="text-[11px] text-muted">
                                  <strong>Denunciante:</strong>{" "}
                                  {rep.unlocked_payload?.reporter_name || "Não informado"}{" "}
                                  {rep.unlocked_payload?.reporter_contact
                                    ? `(${rep.unlocked_payload.reporter_contact})`
                                    : ""}
                                </div>
                              )}
                            <div className="text-[10px] text-green-800">
                              Acesso temporário registrado na trilha de auditoria{" "}
                              {rep.expires_at
                                ? `(válido até ${new Date(rep.expires_at).toLocaleTimeString("pt-BR")})`
                                : "para fins de apuração parlamentar"}
                              .
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-muted italic">
                            <Lock className="h-3 w-3" /> Conteúdo protegido por RLS. Requer justificativa formalizada.
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col sm:items-end gap-2">
                      {canRequestUnlock && (
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Atualizar status de ${rep.protocol_code}`}
                            value={rep.status}
                            disabled={busyReportId === rep.id}
                            onChange={(e) =>
                              handleStatusChange(rep, e.target.value as RestrictedReportRow["status"])
                            }
                            className="appearance-none text-[11px] border border-line rounded px-2 py-1 bg-paper text-ink cursor-pointer"
                          >
                            <option value="received">Recebida</option>
                            <option value="triage">Triagem</option>
                            <option value="under_review">Sob Apuração</option>
                            <option value="referred">Encaminhada</option>
                            <option value="closed">Encerrada</option>
                          </select>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setDelegateTarget(rep);
                              setDelegateError("");
                              setDelegatePurpose("");
                              setDelegateUserId(teamUsers[0]?.userId || "");
                            }}
                          >
                            <UserPlus className="h-3.5 w-3.5 mr-1" /> Delegar 2h
                          </Button>
                        </div>
                      )}
                      {isUnlocked ? (
                        <Button variant="secondary" size="sm" onClick={() => handleHideReport(rep)}>
                          Ocultar Autos
                        </Button>
                      ) : canRequestUnlock ? (
                        <Button
                          variant="primary"
                          size="sm"
                          className="bg-red-700 hover:bg-red-800 border-red-700 text-white"
                          onClick={() => handleRequestAccess(rep)}
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" /> Acessar com Justificativa
                        </Button>
                      ) : (
                        <Badge variant="neutral">Somente Chefia/Titular</Badge>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {canRequestUnlock && grantsAudit.length > 0 && (
          <Card>
            <CardContent className="p-4 space-y-2.5 text-xs">
              <div className="font-semibold text-ink flex items-center gap-1.5">
                <History className="h-4 w-4 text-green" />
                Trilha de Concessões de Sigilo (Auditoria OP-05 — {grantsAudit.length} registros)
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {grantsAudit.map((g) => {
                  const grantee = teamUsers.find((u) => u.userId === g.user_id)?.label || g.user_id.slice(0, 8);
                  const repCode = reports.find((r) => r.id === g.report_id)?.protocol_code || g.report_id.slice(0, 8);
                  return (
                    <div key={g.id} className="p-2 rounded bg-paper border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <div>
                        <strong className="font-mono text-red-800 mr-1.5">{repCode}</strong>
                        <span className="font-medium text-ink">{grantee}</span>
                        <p className="text-[11px] text-muted mt-0.5">{g.purpose}</p>
                      </div>
                      <div className="text-[10px] text-muted text-right shrink-0">
                        <div>Concedido: {new Date(g.granted_at).toLocaleString("pt-BR")}</div>
                        <div>Expira: {new Date(g.expires_at).toLocaleTimeString("pt-BR")}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Modal Registro de Denúncia */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Protocolar Denúncia no Canal Restrito"
      >
        <form onSubmit={handleCreateReport} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Modo de Sigilo</label>
              <Select
                value={intakeMode}
                onChange={(e) => setIntakeMode(e.target.value as "anonymous" | "identified")}
                options={[
                  { value: "anonymous", label: "Anônima (sem identificação)" },
                  { value: "identified", label: "Identificada (sigilo protegido)" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Classificação</label>
              <Select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                options={[
                  { value: "irregularidade", label: "Irregularidade Administrativa" },
                  { value: "desvio", label: "Desvio de Recursos / Obra" },
                  { value: "corrupcao", label: "Suspeita de Corrupção" },
                  { value: "assedio", label: "Assédio / Conduta Funcional" },
                  { value: "outros", label: "Outros" },
                ]}
              />
            </div>
          </div>

          {intakeMode === "identified" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Nome do Denunciante</label>
                <Input
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  placeholder="Opcional — protegido em cofre"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Contato de Retorno</label>
                <Input
                  value={reporterContact}
                  onChange={(e) => setReporterContact(e.target.value)}
                  placeholder="Telefone ou e-mail seguro"
                />
              </div>
            </div>
          )}

          <div>
            <label className="font-semibold block mb-1">Assunto / Fato *</label>
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Resumo objetivo da ocorrência denunciada..."
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Relato Detalhado e Evidências *</label>
            <Textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Descreva datas, órgãos envolvidos, fatos e documentos de referência..."
              rows={4}
            />
          </div>

          {createError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
              {createError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsCreateModalOpen(false)} disabled={isCreating}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={isCreating}
              className="bg-red-700 hover:bg-red-800 border-red-700 text-white"
            >
              {isCreating ? "Protocolando..." : "Protocolar sob Sigilo"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Justificativa de Acesso */}
      <Modal
        isOpen={isAuditModalOpen}
        onClose={() => setIsAuditModalOpen(false)}
        title="Solicitação de Acesso a Conteúdo Restrito"
      >
        <form onSubmit={handleConfirmAccess} className="space-y-4 text-xs">
          <div className="p-2.5 bg-red-50 border border-red-200 rounded text-red-900 space-y-1">
            <strong>Aviso de Rastreabilidade Institucional:</strong>
            <p className="text-[11px]">
              Seu usuário, IP, data, hora e a justificativa fornecida abaixo serão gravados
              em concessão auditada por 2 horas na tabela `report_access_grants`.
            </p>
          </div>

          <div>
            <label className="font-semibold block mb-1">
              Justificativa Legal / Motivo da Visualização *
            </label>
            <Textarea
              value={justification}
              onChange={(e) => {
                setJustification(e.target.value);
                setAuditError("");
              }}
              placeholder="Ex.: Triagem preliminar para encaminhamento de Requerimento à Comissão de Ética e Fiscalização..."
              rows={3}
            />
            {auditError && <p className="text-red-600 text-[11px] mt-1">{auditError}</p>}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsAuditModalOpen(false)} disabled={unlockBusy}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={unlockBusy}
              className="bg-red-700 hover:bg-red-800 border-red-700 text-white"
            >
              {unlockBusy ? "Auditando..." : "Confirmar e Desbloquear"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Delegação Temporária (2h) */}
      <Modal
        isOpen={Boolean(delegateTarget)}
        onClose={() => setDelegateTarget(null)}
        title={`Delegar Acesso Temporário — ${delegateTarget?.protocol_code ?? ""}`}
      >
        <form onSubmit={handleDelegateSubmit} className="space-y-4 text-xs">
          {delegateError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{delegateError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Integrante da Equipe *</label>
            <Select
              value={delegateUserId}
              onChange={(e) => setDelegateUserId(e.target.value)}
              options={
                teamUsers.length === 0
                  ? [{ value: "", label: "Nenhum membro ativo encontrado" }]
                  : teamUsers.map((u) => ({ value: u.userId, label: u.label }))
              }
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Finalidade Legal da Delegação *</label>
            <Textarea
              rows={3}
              value={delegatePurpose}
              onChange={(e) => setDelegatePurpose(e.target.value)}
              placeholder="Ex.: Minuta de requerimento de fiscalização sobre o fato relatado (vigência de 2 horas)."
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setDelegateTarget(null)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={delegateBusy}>
              {delegateBusy ? "Registrando..." : "Conceder Acesso por 2h"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
