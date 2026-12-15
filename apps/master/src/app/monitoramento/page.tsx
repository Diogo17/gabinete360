"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Input,
  Select,
  Textarea,
  Modal,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  Database,
  Key,
  Server,
  HardDrive,
  Cpu,
  RefreshCw,
  Wifi,
  Radio,
  Plus,
  Trash2,
  Edit2,
  Smartphone,
  CheckCircle2,
  RotateCcw,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { getMonitoringTelemetryAction } from "../../lib/actions/control-plane";
import {
  createPlatformIncidentAction,
  updatePlatformIncidentAction,
  deletePlatformIncidentAction,
  listWhatsappInfrastructureAction,
  upsertWhatsappNodeAction,
  deleteWhatsappNodeAction,
  manageWhatsappInstanceAction,
  manageWhatsappQueueItemAction,
} from "../../lib/actions/master-operations";

interface ServiceHealthCard {
  id: string;
  name: string;
  category: string;
  status: "healthy" | "degraded" | "down";
  latency_ms: number;
  last_checked: string;
  details: string;
  iconType: "database" | "auth" | "edge" | "storage" | "workers";
}

interface IncidentRow {
  id: string;
  title: string;
  severity: string;
  status: string;
  summary: string;
  opened_at: string;
  resolved_at: string | null;
}

export default function MonitoringHealthPage() {
  const [services, setServices] = useState<ServiceHealthCard[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [waInfra, setWaInfra] = useState<{ nodes: any[]; instances: any[]; queue: any[] }>({
    nodes: [],
    instances: [],
    queue: [],
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastHeartbeat, setLastHeartbeat] = useState<string>("—");
  const [saving, setSaving] = useState(false);

  // Incident modal
  const [incidentModalOpen, setIncidentModalOpen] = useState(false);
  const [incForm, setIncForm] = useState({
    title: "",
    severity: "sev3" as "sev1" | "sev2" | "sev3" | "sev4",
    summary: "",
  });

  // WhatsApp Node modal
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [nodeForm, setNodeForm] = useState({
    id: "",
    name: "",
    base_url: "",
    global_token: "",
    max_instances: 20,
    status: "active" as "active" | "draining" | "offline",
  });

  const loadTelemetry = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setIsRefreshing(true);
    else setLoading(true);
    setLoadError(null);

    try {
      const [res, waRes] = await Promise.all([
        getMonitoringTelemetryAction(),
        listWhatsappInfrastructureAction(),
      ]);
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setServices(res.data.services);
      setIncidents(res.data.incidents);
      setLastHeartbeat(new Date(res.data.checkedAt).toLocaleTimeString("pt-BR"));
      if (waRes.success) {
        setWaInfra(waRes.data);
      }
    } catch {
      setLoadError("Erro ao sondar serviços do Control Plane.");
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadTelemetry(false);
  }, [loadTelemetry]);

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setActionError(null);
    try {
      const res = await createPlatformIncidentAction(incForm);
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      setIncidentModalOpen(false);
      setIncForm({ title: "", severity: "sev3", summary: "" });
      setActionSuccess("Incidente registrado na plataforma.");
      await loadTelemetry(true);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNode = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setActionError(null);
    try {
      const res = await upsertWhatsappNodeAction({
        id: nodeForm.id || undefined,
        name: nodeForm.name,
        base_url: nodeForm.base_url,
        global_token: nodeForm.global_token || undefined,
        max_instances: nodeForm.max_instances,
        status: nodeForm.status,
      });
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      setNodeModalOpen(false);
      setActionSuccess("Nó Evolution API salvo no cluster.");
      await loadTelemetry(true);
    } finally {
      setSaving(false);
    }
  };

  const avgLatency =
    services.length > 0
      ? (services.reduce((s, item) => s + item.latency_ms, 0) / services.length).toFixed(1)
      : "0";
  const degradedCount = services.filter((s) => s.status !== "healthy").length;
  const openIncidentsCount = incidents.filter(
    (inc) => inc.status !== "resolved" && inc.status !== "closed"
  ).length;

  const getServiceIcon = (type: ServiceHealthCard["iconType"]) => {
    switch (type) {
      case "database":
        return <Database className="h-5 w-5 text-green" />;
      case "auth":
        return <Key className="h-5 w-5 text-green" />;
      case "edge":
        return <Server className="h-5 w-5 text-green" />;
      case "storage":
        return <HardDrive className="h-5 w-5 text-green" />;
      case "workers":
        return <Cpu className="h-5 w-5 text-green" />;
    }
  };

  return (
    <MasterShell
      title="Monitoramento, Incidentes & Cluster WhatsApp"
      subtitle="Sondagem real de PostgreSQL, Auth MFA, Gemini AI, gestão de incidentes e infraestrutura Evolution API"
      badgeText="Telemetria em Tempo Real"
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIncidentModalOpen(true)}
            className="text-xs whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 mr-1" /> Novo Incidente
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => loadTelemetry(true)}
            disabled={isRefreshing || loading}
            className="text-xs whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isRefreshing ? "animate-spin" : ""}`} />
            {isRefreshing ? "Sondando..." : "Atualizar Telemetria"}
          </Button>
        </div>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Sondagem em Tempo Real:</strong> Mede latência contra PostgreSQL, Control Plane, Supabase Auth, Gemini API e nós Evolution WhatsApp.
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

      {loading ? (
        <div className="space-y-4">
          <SkeletonLoader variant="card" count={3} />
          <SkeletonLoader variant="table-row" count={3} />
        </div>
      ) : loadError ? (
        <ErrorState title="Falha na sondagem de telemetria" message={loadError} retryLabel="Sondar Novamente" onRetry={() => loadTelemetry(false)} />
      ) : (
        <>
          <div className="rounded-lg border border-line bg-card p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-mint text-green">
                <Radio className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold font-heading text-ink">
                    {degradedCount === 0
                      ? "Todos os Serviços Sondados Operando Normalmente"
                      : `${degradedCount} Serviço(s) em Estado Degradado`}
                  </h2>
                  <Badge variant={degradedCount === 0 ? "green" : "amber"} dot>
                    {degradedCount === 0 ? "Saudável" : "Atenção"}
                  </Badge>
                </div>
                <p className="text-xs text-muted mt-0.5">
                  Latência média medida: <strong>{avgLatency} ms</strong> · Última sondagem: {lastHeartbeat}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-6 border-t md:border-t-0 md:border-l border-line pt-3 md:pt-0 md:pl-6">
              <div>
                <span className="text-[10px] uppercase font-bold text-muted block">Serviços</span>
                <span className="text-xl font-bold font-heading text-green">{services.length}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-muted block">Incidentes Abertos</span>
                <span className="text-xl font-bold font-heading text-ink">{openIncidentsCount}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-muted block">Nós WhatsApp</span>
                <span className="text-xl font-bold font-heading text-ink">{waInfra.nodes.length}</span>
              </div>
            </div>
          </div>

          {/* Services Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {services.map((svc) => (
              <Card key={svc.id} className="border border-line hover:border-green/40 transition-colors">
                <CardHeader className="pb-3 flex-row items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-md bg-paper border border-line">{getServiceIcon(svc.iconType)}</div>
                    <div>
                      <h3 className="font-heading font-bold text-xs text-ink">{svc.name}</h3>
                      <span className="text-[10px] text-muted">{svc.category}</span>
                    </div>
                  </div>
                  <Badge variant={svc.status === "healthy" ? "green" : svc.status === "degraded" ? "amber" : "red"} dot>
                    {svc.status === "healthy" ? "Saudável" : svc.status === "degraded" ? "Degradado" : "Indisponível"}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <p className="text-[11px] text-muted leading-tight border-b border-line pb-2.5">{svc.details}</p>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded bg-paper/50 p-2 border border-line/60">
                      <span className="text-[10px] text-muted block">Latência Real:</span>
                      <span className="font-bold text-ink flex items-center gap-1">
                        <Wifi className="h-3 w-3 text-green" /> {svc.latency_ms} ms
                      </span>
                    </div>
                    <div className="rounded bg-paper/50 p-2 border border-line/60">
                      <span className="text-[10px] text-muted block">Checagem:</span>
                      <span className="font-bold text-ink">{new Date(svc.last_checked).toLocaleTimeString("pt-BR")}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* WhatsApp Infrastructure Cluster */}
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-green" /> Infraestrutura WhatsApp (Nós &amp; Instâncias Evolution API)
                </CardTitle>
                <p className="text-xs text-muted mt-0.5">
                  Gerencie servidores Evolution, sessões conectadas dos gabinetes e fila de mensagens
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="text-xs whitespace-nowrap"
                onClick={() => {
                  setNodeForm({ id: "", name: "", base_url: "", global_token: "", max_instances: 20, status: "active" });
                  setNodeModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Novo Nó Evolution
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="overflow-x-auto border border-line rounded-lg">
                <Table>
                  <Thead>
                    <Tr>
                      <Th>Nó / Endpoint</Th>
                      <Th>Instâncias</Th>
                      <Th>Status</Th>
                      <Th className="text-right">Ações</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {waInfra.nodes.length === 0 ? (
                      <Tr>
                        <Td colSpan={4} className="text-center py-6 text-xs text-muted">Nenhum nó cadastrado em `whatsapp_nodes`.</Td>
                      </Tr>
                    ) : (
                      waInfra.nodes.map((node) => (
                        <Tr key={node.id}>
                          <Td>
                            <div className="font-semibold text-xs text-ink">{node.name}</div>
                            <div className="text-[11px] font-mono text-muted">{node.base_url}</div>
                          </Td>
                          <Td className="text-xs text-ink font-mono">
                            {node.active_instances ?? 0} / {node.max_instances ?? 20}
                          </Td>
                          <Td>
                            <Badge variant={node.status === "active" ? "green" : node.status === "draining" ? "amber" : "red"} dot>
                              {node.status}
                            </Badge>
                          </Td>
                          <Td className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0"
                                onClick={() => {
                                  setNodeForm({
                                    id: node.id,
                                    name: node.name,
                                    base_url: node.base_url,
                                    global_token: "",
                                    max_instances: node.max_instances ?? 20,
                                    status: node.status || "active",
                                  });
                                  setNodeModalOpen(true);
                                }}
                              >
                                <Edit2 className="h-3.5 w-3.5 text-muted" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0 text-red hover:bg-red/10"
                                onClick={async () => {
                                  if (!confirm(`Remover nó WhatsApp "${node.name}"?`)) return;
                                  const r = await deleteWhatsappNodeAction(node.id);
                                  if (!r.success) setActionError(r.error);
                                  else await loadTelemetry(true);
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </Td>
                        </Tr>
                      ))
                    )}
                  </Tbody>
                </Table>
              </div>

              {waInfra.instances.length > 0 && (
                <div className="overflow-x-auto border border-line rounded-lg">
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>Gabinete / Instância</Th>
                        <Th>Telefone</Th>
                        <Th>Status</Th>
                        <Th className="text-right">Ações</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {waInfra.instances.map((inst) => (
                        <Tr key={inst.id}>
                          <Td>
                            <div className="font-semibold text-xs text-ink">{inst.organization_name}</div>
                            <div className="text-[10px] font-mono text-muted">{inst.instance_name}</div>
                          </Td>
                          <Td className="text-xs font-mono text-ink">{inst.phone_number || "—"}</Td>
                          <Td>
                            <Badge variant={inst.status === "connected" ? "green" : inst.status === "connecting" ? "amber" : "neutral"}>
                              {inst.status}
                            </Badge>
                          </Td>
                          <Td className="text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {inst.status !== "disconnected" && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-[11px]"
                                  onClick={async () => {
                                    const r = await manageWhatsappInstanceAction(inst.id, "disconnect");
                                    if (!r.success) setActionError(r.error);
                                    else await loadTelemetry(true);
                                  }}
                                >
                                  Desconectar
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0 text-red hover:bg-red/10"
                                onClick={async () => {
                                  if (!confirm("Remover registro desta instância WhatsApp?")) return;
                                  const r = await manageWhatsappInstanceAction(inst.id, "delete");
                                  if (!r.success) setActionError(r.error);
                                  else await loadTelemetry(true);
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                </div>
              )}

              {waInfra.queue.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-ink">Fila Recente WhatsApp (`whatsapp_outbound_queue`)</div>
                  <div className="overflow-x-auto border border-line rounded-lg">
                    <Table>
                      <Thead>
                        <Tr>
                          <Th>Destino / Tipo</Th>
                          <Th>Tentativas</Th>
                          <Th>Status / Erro</Th>
                          <Th className="text-right">Ações</Th>
                        </Tr>
                      </Thead>
                      <Tbody>
                        {waInfra.queue.slice(0, 15).map((q) => (
                          <Tr key={q.id}>
                            <Td className="text-xs font-mono">{q.phone} · {q.message_type}</Td>
                            <Td className="text-xs">{q.attempts}</Td>
                            <Td className="text-xs">
                              <Badge variant={q.status === "sent" ? "green" : q.status === "failed" ? "red" : "amber"}>
                                {q.status}
                              </Badge>
                              {q.last_error && <div className="text-[10px] text-red mt-0.5">{q.last_error}</div>}
                            </Td>
                            <Td className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                {q.status === "failed" && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs text-green"
                                    onClick={async () => {
                                      const r = await manageWhatsappQueueItemAction(q.id, "retry");
                                      if (!r.success) setActionError(r.error);
                                      else await loadTelemetry(true);
                                    }}
                                  >
                                    <RotateCcw className="h-3 w-3 mr-1" /> Reenfileirar
                                  </Button>
                                )}
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0 text-red"
                                  onClick={async () => {
                                    const r = await manageWhatsappQueueItemAction(q.id, "delete");
                                    if (!r.success) setActionError(r.error);
                                    else await loadTelemetry(true);
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </Td>
                          </Tr>
                        ))}
                      </Tbody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Incident History CRUD Section */}
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Gestão de Incidentes (`platform_incidents`)</CardTitle>
                <p className="text-xs text-muted mt-0.5">Registre, acompanhe e encerre ocorrências técnicas da plataforma</p>
              </div>
              <Badge variant="neutral">{incidents.length} registro(s)</Badge>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <Thead>
                  <Tr>
                    <Th>Incidente / Resumo</Th>
                    <Th>Severidade</Th>
                    <Th>Abertura</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Ações</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {incidents.length === 0 ? (
                    <Tr>
                      <Td colSpan={5} className="text-center py-8 text-xs text-muted">Nenhum incidente registrado.</Td>
                    </Tr>
                  ) : (
                    incidents.map((inc) => (
                      <Tr key={inc.id} className="hover:bg-paper/30 transition-colors">
                        <Td>
                          <div className="font-semibold text-xs text-ink">{inc.title}</div>
                          <div className="text-[11px] text-muted mt-0.5">{inc.summary}</div>
                        </Td>
                        <Td>
                          <Badge variant="neutral" className="text-[9px] uppercase">{inc.severity}</Badge>
                        </Td>
                        <Td className="text-xs text-muted whitespace-nowrap">
                          {new Date(inc.opened_at).toLocaleString("pt-BR")}
                        </Td>
                        <Td>
                          <select
                            aria-label={`Status do incidente ${inc.title}`}
                            value={inc.status}
                            onChange={async (e) => {
                              const r = await updatePlatformIncidentAction(inc.id, { status: e.target.value as any });
                              if (!r.success) setActionError(r.error);
                              else await loadTelemetry(true);
                            }}
                            className="appearance-none rounded border border-line bg-surface px-2.5 py-1 text-xs text-ink cursor-pointer"
                          >
                            <option value="open">Aberto</option>
                            <option value="investigating">Investigando</option>
                            <option value="mitigating">Mitigando</option>
                            <option value="resolved">Resolvido</option>
                            <option value="closed">Encerrado</option>
                          </select>
                        </Td>
                        <Td className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-red hover:bg-red/10"
                            onClick={async () => {
                              if (!confirm(`Excluir incidente "${inc.title}"?`)) return;
                              const r = await deletePlatformIncidentAction(inc.id);
                              if (!r.success) setActionError(r.error);
                              else await loadTelemetry(true);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </Td>
                      </Tr>
                    ))
                  )}
                </Tbody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      {/* Modal: Create Incident */}
      <Modal
        isOpen={incidentModalOpen}
        onClose={() => setIncidentModalOpen(false)}
        title="Registrar Novo Incidente da Plataforma"
        size="md"
      >
        <form onSubmit={handleCreateIncident} className="space-y-4">
          <Input
            label="Título do Incidente *"
            value={incForm.title}
            onChange={(e) => setIncForm({ ...incForm, title: e.target.value })}
            required
          />
          <Select
            label="Severidade *"
            value={incForm.severity}
            onChange={(e) => setIncForm({ ...incForm, severity: e.target.value as any })}
            options={[
              { value: "sev1", label: "SEV1 — Crítico (Indisponibilidade total)" },
              { value: "sev2", label: "SEV2 — Alto (Impacto parcial grave)" },
              { value: "sev3", label: "SEV3 — Médio (Degradação isolada)" },
              { value: "sev4", label: "SEV4 — Baixo / Manutenção preventiva" },
            ]}
          />
          <Textarea
            label="Descrição / Plano de Mitigação"
            rows={3}
            value={incForm.summary}
            onChange={(e) => setIncForm({ ...incForm, summary: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setIncidentModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Registrando..." : "Abrir Incidente"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: WhatsApp Node */}
      <Modal
        isOpen={nodeModalOpen}
        onClose={() => setNodeModalOpen(false)}
        title={nodeForm.id ? "Editar Nó Evolution API" : "Adicionar Nó Evolution API"}
        size="md"
      >
        <form onSubmit={handleSaveNode} className="space-y-4">
          <Input
            label="Nome do Nó *"
            placeholder="Ex: evolution-br-01"
            value={nodeForm.name}
            onChange={(e) => setNodeForm({ ...nodeForm, name: e.target.value })}
            required
          />
          <Input
            label="URL Base Evolution API *"
            placeholder="https://evolution.seudominio.com"
            value={nodeForm.base_url}
            onChange={(e) => setNodeForm({ ...nodeForm, base_url: e.target.value })}
            required
          />
          <Input
            label={nodeForm.id ? "Novo Global Token (opcional)" : "Global Token Evolution API *"}
            type="password"
            value={nodeForm.global_token}
            onChange={(e) => setNodeForm({ ...nodeForm, global_token: e.target.value })}
            required={!nodeForm.id}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Capacidade Máx. Instâncias"
              type="number"
              value={String(nodeForm.max_instances)}
              onChange={(e) => setNodeForm({ ...nodeForm, max_instances: Number(e.target.value) })}
            />
            <Select
              label="Status Operacional"
              value={nodeForm.status}
              onChange={(e) => setNodeForm({ ...nodeForm, status: e.target.value as any })}
              options={[
                { value: "active", label: "Ativo" },
                { value: "draining", label: "Drenando (Sem novas sessões)" },
                { value: "offline", label: "Offline" },
              ]}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setNodeModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Nó"}
            </Button>
          </div>
        </form>
      </Modal>
    </MasterShell>
  );
}
