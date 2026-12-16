"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Select,
  ResponsiveTable,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import { RotateCw, Terminal, Plus, XCircle, Trash2, CheckCircle2 } from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listProvisioningJobsAction,
  completeProvisioningJobAction,
  listTenantsWithDetailsAction,
} from "../../lib/actions/control-plane";
import {
  triggerProvisioningJobAction,
  cancelOrDeleteProvisioningJobAction,
} from "../../lib/actions/master-operations";

interface EnrichedProvisioningStep {
  id: string;
  job_id: string;
  step_number: number;
  step_name: string;
  status: string;
  error_details?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

interface EnrichedProvisioningJob {
  id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_slug: string;
  customer_type: "individual_cabinet" | "municipal_chamber";
  job_type: string;
  status: string;
  current_step: string;
  idempotency_key: string;
  safe_error_summary?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  requested_at: string;
  steps: EnrichedProvisioningStep[];
}

const PIPELINE_STAGES = [
  { key: "draft", label: "Rascunho", desc: "Cadastro inicial do inquilino" },
  { key: "pending_provisioning", label: "Pendente", desc: "Enfileirado para execução" },
  { key: "provisioning", label: "Provisionando", desc: "Execução dos scripts e papéis" },
  { key: "ready", label: "Pronto", desc: "Instância operacional configurada" },
  { key: "active", label: "Ativo", desc: "Gabinete liberado em produção" },
];

const JOB_TYPE_LABELS: Record<string, string> = {
  create: "Criação de Gabinete",
  sync_entitlements: "Sincronizar Módulos",
  suspend: "Suspensão",
  resume: "Reativação",
  close: "Encerramento",
  rotate_integration: "Rotação de Chaves",
};

export default function ProvisioningPipelinePage() {
  const [jobs, setJobs] = useState<EnrichedProvisioningJob[]>([]);
  const [tenants, setTenants] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<EnrichedProvisioningJob | null>(null);
  const [isRetrying, setIsRetrying] = useState<string | null>(null);

  // Trigger modal
  const [triggerModalOpen, setTriggerModalOpen] = useState(false);
  const [triggerTenantId, setTriggerTenantId] = useState("");
  const [triggerJobType, setTriggerJobType] = useState<
    "create" | "sync_entitlements" | "suspend" | "resume" | "close" | "rotate_integration"
  >("sync_entitlements");
  const [triggering, setTriggering] = useState(false);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, tenRes] = await Promise.all([
        listProvisioningJobsAction(),
        listTenantsWithDetailsAction(),
      ]);
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setJobs(res.data as EnrichedProvisioningJob[]);
      if (tenRes.success) {
        const list = (tenRes.data as any[]).map((t) => ({ id: t.id, name: t.name, slug: t.slug }));
        setTenants(list);
        if (!triggerTenantId && list[0]?.id) {
          setTriggerTenantId(list[0].id);
        }
      }
    } catch {
      setLoadError("Erro ao carregar fila de provisionamento.");
    } finally {
      setLoading(false);
    }
  }, [triggerTenantId]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const handleRetryOrCompleteJob = async (jobId: string) => {
    setIsRetrying(jobId);
    setActionError(null);
    try {
      const res = await completeProvisioningJobAction(jobId);
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      setActionSuccess("Pipeline concluído e tenant marcado como ativo.");
      await loadJobs();
    } finally {
      setIsRetrying(null);
    }
  };

  const handleTriggerPipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!triggerTenantId) return;
    setTriggering(true);
    setActionError(null);
    try {
      const res = await triggerProvisioningJobAction(triggerTenantId, triggerJobType);
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      setTriggerModalOpen(false);
      setActionSuccess("Novo job de provisionamento enfileirado.");
      await loadJobs();
    } finally {
      setTriggering(false);
    }
  };

  const getStepDisplayName = (name: string) => {
    switch (name) {
      case "create_database_schema":
        return "1. Criar Schemas e Tabelas";
      case "seed_core_roles":
        return "2. Popular Papéis & Permissões Base";
      case "configure_rls_policies":
        return "3. Configurar Políticas RLS Multi-Tenant";
      case "allocate_modules":
        return "4. Habilitar Entitlements de Módulos";
      case "generate_owner_invite":
        return "5. Gerar Convite de Acesso Administrativo";
      case "verify_custom_domain":
        return "6. Validar Domínio e Certificado TLS";
      default:
        return name;
    }
  };

  return (
    <MasterShell
      title="Pipeline Visual de Provisionamento"
      subtitle="Automação idempotente de provisionamento no Control Plane"
      badgeText="Motor de Provisionamento"
      actions={
        <Button
          variant="primary"
          size="sm"
          className="text-xs whitespace-nowrap"
          onClick={() => setTriggerModalOpen(true)}
        >
          <Plus className="h-3.5 w-3.5 mr-1" /> Disparar Pipeline
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Automação Idempotente:</strong> Todo provisionamento é protegido por chave única (<code>idempotency_key</code>) e auditado em <code>platform_audit_events</code>.
      </NoticeBanner>

      {actionError && (
        <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-xs text-green font-semibold flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {actionSuccess}
          </span>
          <button type="button" onClick={() => setActionSuccess(null)} className="underline cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      <Card className="p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-heading font-bold text-sm text-ink">Fluxo do Ciclo de Vida do Inquilino (Máquina de Estados)</h3>
            <p className="text-xs text-muted">Transição de estados do Control Plane até liberação no ambiente do cliente</p>
          </div>
          <Badge variant="green" dot>Sincronizado</Badge>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-3">
          {PIPELINE_STAGES.map((stage, idx) => (
            <div
              key={stage.key}
              className={`rounded-lg border p-3 text-center transition-all ${
                stage.key === "active" ? "border-green bg-mint/40" : "border-line bg-paper/40"
              }`}
            >
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-card border border-line text-[10px] font-bold text-ink">
                  {idx + 1}
                </span>
                <span className="text-xs font-bold text-ink">{stage.label}</span>
              </div>
              <p className="text-[10px] text-muted leading-tight">{stage.desc}</p>
            </div>
          ))}
        </div>
      </Card>

      {loading ? (
        <Card>
          <CardContent className="p-4">
            <SkeletonLoader variant="table-row" count={4} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <ErrorState title="Erro ao carregar fila de provisionamento" message={loadError} retryLabel="Tentar novamente" onRetry={loadJobs} />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Tarefas de Provisionamento</CardTitle>
              <p className="text-xs text-muted mt-0.5">{jobs.length} execução(ões) registrada(s)</p>
            </div>
            <Badge variant="green" dot>Fila Conectada</Badge>
          </CardHeader>
          <CardContent className="p-3 md:p-0">
            <ResponsiveTable
              data={jobs}
              keyExtractor={(job) => job.id}
              emptyMessage="Nenhum job de provisionamento registrado até o momento."
              columns={[
                {
                  key: "tenant",
                  header: "Inquilino / Chave",
                  mobileRole: "title",
                  cell: (job) => (
                    <div>
                      <div className="font-semibold text-xs text-ink">{job.tenant_name}</div>
                      <div className="text-[10px] text-muted font-mono break-all">{job.idempotency_key}</div>
                    </div>
                  ),
                },
                {
                  key: "job_type",
                  header: "Tipo de Tarefa",
                  mobileLabel: "Tipo",
                  mobileRole: "subtitle",
                  cell: (job) => (
                    <Badge variant="neutral" className="text-[10px]">
                      {JOB_TYPE_LABELS[job.job_type] || job.job_type}
                    </Badge>
                  ),
                },
                {
                  key: "current_step",
                  header: "Etapa Atual",
                  mobileLabel: "Etapa",
                  cell: (job) => (
                    <span className="font-mono text-xs font-medium text-ink">{job.current_step}</span>
                  ),
                },
                {
                  key: "status",
                  header: "Status",
                  mobileRole: "badge",
                  cell: (job) =>
                    job.status === "succeeded" ? (
                      <Badge variant="green" dot>Concluído</Badge>
                    ) : job.status === "running" || job.status === "queued" ? (
                      <Badge variant="amber" dot>{job.status === "queued" ? "Na Fila" : "Executando"}</Badge>
                    ) : job.status === "cancelled" ? (
                      <Badge variant="neutral" dot>Cancelado</Badge>
                    ) : (
                      <Badge variant="red" dot>Falhou</Badge>
                    ),
                },
                {
                  key: "started_at",
                  header: "Início",
                  mobileLabel: "Início",
                  className: "text-xs text-muted",
                  cell: (job) =>
                    job.started_at || job.requested_at
                      ? new Date(job.started_at || job.requested_at).toLocaleString("pt-BR")
                      : "—",
                },
                {
                  key: "actions",
                  header: "Ações",
                  headerClassName: "text-right",
                  className: "text-right",
                  mobileRole: "actions",
                  cell: (job) => (
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedJob(job)}
                        className="text-xs text-green hover:underline min-h-[44px] lg:min-h-[28px] lg:h-7 px-2 whitespace-nowrap"
                      >
                        <Terminal className="h-3.5 w-3.5 mr-1" /> Logs
                      </Button>

                      {job.status !== "succeeded" && job.status !== "cancelled" && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isRetrying === job.id}
                            onClick={() => handleRetryOrCompleteJob(job.id)}
                            className="text-xs text-green min-h-[44px] lg:min-h-[28px] lg:h-7 px-2 whitespace-nowrap"
                          >
                            <RotateCw className={`h-3 w-3 mr-1 ${isRetrying === job.id ? "animate-spin" : ""}`} />
                            Concluir
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={async () => {
                              const r = await cancelOrDeleteProvisioningJobAction(job.id, "cancel");
                              if (!r.success) setActionError(r.error);
                              else await loadJobs();
                            }}
                            title="Cancelar Job"
                            className="text-amber-700 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          if (!confirm("Remover registro de job de provisionamento?")) return;
                          const r = await cancelOrDeleteProvisioningJobAction(job.id, "delete");
                          if (!r.success) setActionError(r.error);
                          else await loadJobs();
                        }}
                        title="Excluir Job"
                        className="text-red hover:bg-red/10 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </CardContent>
        </Card>
      )}

      {/* Modal: Trigger New Pipeline */}
      <Modal
        isOpen={triggerModalOpen}
        onClose={() => setTriggerModalOpen(false)}
        title="Disparar Novo Pipeline de Provisionamento"
        description="Enfileira e executa job idempotente para o cliente selecionado."
        size="md"
      >
        <form onSubmit={handleTriggerPipeline} className="space-y-4">
          <Select
            label="Inquilino Alvo *"
            value={triggerTenantId}
            onChange={(e) => setTriggerTenantId(e.target.value)}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.slug})</option>
            ))}
          </Select>

          <Select
            label="Tipo de Operação *"
            value={triggerJobType}
            onChange={(e) => setTriggerJobType(e.target.value as any)}
            options={[
              { value: "sync_entitlements", label: "sync_entitlements — Ressincronizar módulos e limites" },
              { value: "create", label: "create — Provisionamento completo inicial" },
              { value: "rotate_integration", label: "rotate_integration — Rotacionar tokens/webhooks" },
              { value: "suspend", label: "suspend — Suspender ambiente" },
              { value: "resume", label: "resume — Reativar ambiente" },
              { value: "close", label: "close — Encerramento controlado" },
            ]}
          />

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setTriggerModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={triggering || !triggerTenantId}>
              {triggering ? "Disparando..." : "Executar Pipeline"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Provisioning Steps Log Viewer */}
      <Modal
        isOpen={!!selectedJob}
        onClose={() => setSelectedJob(null)}
        title={`Logs de Provisionamento: ${selectedJob?.tenant_name}`}
        description={`Chave de idempotência: ${selectedJob?.idempotency_key}`}
        size="lg"
      >
        {selectedJob && (
          <div className="space-y-4">
            <div className="rounded border border-line bg-ink text-white p-4 font-mono text-xs space-y-2">
              <div className="flex items-center justify-between border-b border-white/10 pb-2 text-white/60">
                <span>[EXECUÇÃO CONTROL PLANE]</span>
                <span>JOB ID: {selectedJob.id}</span>
              </div>
              {selectedJob.steps.map((step) => (
                <div key={step.id} className="flex items-start justify-between py-1 text-[11px]">
                  <div className="flex items-center gap-2">
                    {step.status === "succeeded" ? (
                      <span className="text-emerald-400">✔</span>
                    ) : step.status === "running" ? (
                      <span className="text-amber-400">▶</span>
                    ) : step.status === "failed" ? (
                      <span className="text-rose-400">✖</span>
                    ) : (
                      <span className="text-white/30">○</span>
                    )}
                    <span className={step.status === "failed" ? "text-rose-300" : "text-white/90"}>
                      {getStepDisplayName(step.step_name)}
                    </span>
                  </div>
                  <div className="text-right text-white/50">
                    {step.status === "succeeded" && step.completed_at && (
                      <span>OK ({new Date(step.completed_at).toLocaleTimeString("pt-BR")})</span>
                    )}
                    {step.status === "running" && <span className="text-amber-300">EXECUTANDO</span>}
                    {step.status === "failed" && <span className="text-rose-400">FALHOU</span>}
                    {step.status === "pending" && <span>PENDENTE</span>}
                    {step.status === "skipped" && <span>IGNORADO</span>}
                  </div>
                </div>
              ))}
              {selectedJob.safe_error_summary && (
                <div className="mt-3 p-2 rounded bg-rose-950/80 border border-rose-800 text-rose-200 text-[11px]">
                  <strong>Observação:</strong> {selectedJob.safe_error_summary}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-muted">Status: <strong className="uppercase">{selectedJob.status}</strong></span>
              <div className="flex items-center gap-2">
                {selectedJob.status !== "succeeded" && selectedJob.status !== "cancelled" && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      void handleRetryOrCompleteJob(selectedJob.id);
                      setSelectedJob(null);
                    }}
                  >
                    <RotateCw className="h-3 w-3 mr-1" /> Concluir Pipeline Agora
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setSelectedJob(null)}>Fechar</Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </MasterShell>
  );
}
