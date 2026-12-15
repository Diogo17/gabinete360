"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  RotateCw,
  Terminal,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listProvisioningJobsAction,
  completeProvisioningJobAction,
} from "../../lib/actions/control-plane";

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
  { key: "draft", label: "Draft", desc: "Cadastro inicial do tenant" },
  { key: "pending_provisioning", label: "Pendente", desc: "Enfileirado para execução" },
  { key: "provisioning", label: "Provisionando", desc: "Execução dos scripts e roles" },
  { key: "ready", label: "Pronto", desc: "Instância operacional configurada" },
  { key: "active", label: "Ativo", desc: "Gabinete liberado em produção" },
];

export default function ProvisioningPipelinePage() {
  const [jobs, setJobs] = useState<EnrichedProvisioningJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<EnrichedProvisioningJob | null>(null);
  const [isRetrying, setIsRetrying] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listProvisioningJobsAction();
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setJobs(res.data as EnrichedProvisioningJob[]);
    } catch {
      setLoadError("Erro ao carregar fila de provisionamento.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const handleRetryOrCompleteJob = async (jobId: string) => {
    setIsRetrying(jobId);
    setLoadError(null);
    try {
      const res = await completeProvisioningJobAction(jobId);
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      await loadJobs();
    } finally {
      setIsRetrying(null);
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
      subtitle="Automação idempotente de provisionamento no banco Control Plane (`tenant_provisioning_jobs`)"
      badgeText="Provisioning Engine"
    >
      <NoticeBanner variant="institutional">
        <strong>Automação Idempotente:</strong> Todo provisionamento é protegido por chave única de idempotência (<code>idempotency_key</code>) e auditado em <code>platform_audit_events</code>.
      </NoticeBanner>

      {/* Visual Pipeline Header */}
      <Card className="p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-heading font-bold text-sm text-ink">
              Fluxo do Ciclo de Vida do Tenant (State Machine)
            </h3>
            <p className="text-xs text-muted">
              Transição de estados do Control Plane até liberação no Operational Plane
            </p>
          </div>
          <Badge variant="green" dot>Sincronizado</Badge>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-3">
          {PIPELINE_STAGES.map((stage, idx) => (
            <div
              key={stage.key}
              className={`rounded-lg border p-3 text-center transition-all ${
                stage.key === "active"
                  ? "border-green bg-mint/40"
                  : "border-line bg-paper/40"
              }`}
            >
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white border border-line text-[10px] font-bold text-ink">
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
        <ErrorState
          title="Erro ao carregar fila de provisionamento"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadJobs}
        />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Tarefas de Provisionamento (`tenant_provisioning_jobs`)</CardTitle>
              <p className="text-xs text-muted mt-0.5">
                {jobs.length} execução(ões) registrada(s) no banco Control Plane
              </p>
            </div>
            <Badge variant="green" dot>
              Worker Pool Conectado
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <Thead>
                <Tr>
                  <Th>Inquilino / Chave</Th>
                  <Th>Tipo de Job</Th>
                  <Th>Etapa Atual</Th>
                  <Th>Status</Th>
                  <Th>Início</Th>
                  <Th className="text-right">Ações</Th>
                </Tr>
              </Thead>
              <Tbody>
                {jobs.length === 0 ? (
                  <Tr>
                    <Td colSpan={6} className="text-center py-8 text-xs text-muted">
                      Nenhum job de provisionamento registrado até o momento.
                    </Td>
                  </Tr>
                ) : (
                  jobs.map((job) => (
                    <Tr key={job.id} className="hover:bg-paper/40 transition-colors">
                      <Td>
                        <div className="font-semibold text-xs text-ink">{job.tenant_name}</div>
                        <div className="text-[10px] text-muted font-mono">
                          {job.idempotency_key}
                        </div>
                      </Td>
                      <Td>
                        <Badge variant="neutral" className="text-[10px]">
                          {job.job_type}
                        </Badge>
                      </Td>
                      <Td>
                        <span className="font-mono text-xs font-medium text-ink">
                          {job.current_step}
                        </span>
                      </Td>
                      <Td>
                        {job.status === "succeeded" ? (
                          <Badge variant="green" dot>
                            Concluído
                          </Badge>
                        ) : job.status === "running" || job.status === "queued" ? (
                          <Badge variant="amber" dot>
                            {job.status === "queued" ? "Na Fila" : "Executando"}
                          </Badge>
                        ) : (
                          <Badge variant="red" dot>
                            {job.status}
                          </Badge>
                        )}
                      </Td>
                      <Td className="text-xs text-muted">
                        {job.started_at || job.requested_at
                          ? new Date(job.started_at || job.requested_at).toLocaleString("pt-BR")
                          : "—"}
                      </Td>
                      <Td className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setSelectedJob(job)}
                            className="text-xs text-green hover:underline h-7 px-2"
                          >
                            <Terminal className="h-3.5 w-3.5 mr-1" />
                            Ver Logs
                          </Button>

                          {job.status !== "succeeded" && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={isRetrying === job.id}
                              onClick={() => handleRetryOrCompleteJob(job.id)}
                              className="text-xs text-green h-7 px-2.5"
                            >
                              <RotateCw
                                className={`h-3 w-3 mr-1 ${isRetrying === job.id ? "animate-spin" : ""}`}
                              />
                              {isRetrying === job.id ? "Finalizando..." : "Concluir / Retentar"}
                            </Button>
                          )}
                        </div>
                      </Td>
                    </Tr>
                  ))
                )}
              </Tbody>
            </Table>
          </CardContent>
        </Card>
      )}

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
                    {step.status === "running" && (
                      <span className="text-amber-300">EXECUTANDO</span>
                    )}
                    {step.status === "failed" && <span className="text-rose-400">FALHOU</span>}
                    {step.status === "pending" && <span>PENDENTE</span>}
                  </div>
                </div>
              ))}
              {selectedJob.safe_error_summary && (
                <div className="mt-3 p-2 rounded bg-rose-950/80 border border-rose-800 text-rose-200 text-[11px]">
                  <strong>Erro reportado:</strong> {selectedJob.safe_error_summary}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-muted">
                Status: <strong className="uppercase">{selectedJob.status}</strong>
              </span>
              <div className="flex items-center gap-2">
                {selectedJob.status !== "succeeded" && (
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
                <Button variant="outline" size="sm" onClick={() => setSelectedJob(null)}>
                  Fechar
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </MasterShell>
  );
}
