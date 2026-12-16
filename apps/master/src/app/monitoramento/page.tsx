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
  ResponsiveTable,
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
  CheckCircle2,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { getMonitoringTelemetryAction } from "../../lib/actions/control-plane";
import {
  createPlatformIncidentAction,
  updatePlatformIncidentAction,
  deletePlatformIncidentAction,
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

  const loadTelemetry = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setIsRefreshing(true);
    else setLoading(true);
    setLoadError(null);

    try {
      const res = await getMonitoringTelemetryAction();
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setServices(res.data.services);
      setIncidents(res.data.incidents);
      setLastHeartbeat(new Date(res.data.checkedAt).toLocaleTimeString("pt-BR"));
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
      title="Monitoramento & Incidentes da Plataforma"
      subtitle="Sondagem real de PostgreSQL, Auth MFA, Storage, Gemini AI e gestão de incidentes"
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
        <strong>Sondagem em Tempo Real:</strong> Mede latência contra PostgreSQL, Control Plane, Supabase Auth, Storage e Gemini AI Engine.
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

          {/* Incident History CRUD Section */}
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Gestão de Incidentes da Plataforma</CardTitle>
                <p className="text-xs text-muted mt-0.5">Registre, acompanhe e encerre ocorrências técnicas da plataforma</p>
              </div>
              <Badge variant="neutral">{incidents.length} registro(s)</Badge>
            </CardHeader>
            <CardContent className="p-3 md:p-0">
              <ResponsiveTable
                data={incidents}
                keyExtractor={(inc) => inc.id}
                emptyMessage="Nenhum incidente registrado."
                columns={[
                  {
                    key: "title",
                    header: "Incidente / Resumo",
                    mobileRole: "title",
                    cell: (inc) => (
                      <div>
                        <div className="font-semibold text-xs text-ink">{inc.title}</div>
                        <div className="text-[11px] text-muted mt-0.5">{inc.summary}</div>
                      </div>
                    ),
                  },
                  {
                    key: "severity",
                    header: "Severidade",
                    mobileLabel: "Severidade",
                    mobileRole: "subtitle",
                    cell: (inc) => (
                      <Badge variant="neutral" className="text-[9px] uppercase">{inc.severity}</Badge>
                    ),
                  },
                  {
                    key: "opened_at",
                    header: "Abertura",
                    mobileLabel: "Abertura",
                    className: "text-xs text-muted whitespace-nowrap",
                    cell: (inc) => new Date(inc.opened_at).toLocaleString("pt-BR"),
                  },
                  {
                    key: "status",
                    header: "Status",
                    mobileRole: "badge",
                    cell: (inc) => (
                      <select
                        aria-label={`Status do incidente ${inc.title}`}
                        value={inc.status}
                        onChange={async (e) => {
                          const r = await updatePlatformIncidentAction(inc.id, { status: e.target.value as any });
                          if (!r.success) setActionError(r.error);
                          else await loadTelemetry(true);
                        }}
                        className="appearance-none min-h-[44px] lg:min-h-[34px] rounded border border-line bg-surface px-2.5 py-1 text-xs text-ink cursor-pointer"
                      >
                        <option value="open">Aberto</option>
                        <option value="investigating">Investigando</option>
                        <option value="mitigating">Mitigando</option>
                        <option value="resolved">Resolvido</option>
                        <option value="closed">Encerrado</option>
                      </select>
                    ),
                  },
                  {
                    key: "actions",
                    header: "Ações",
                    headerClassName: "text-right",
                    className: "text-right",
                    mobileRole: "actions",
                    cell: (inc) => (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0 text-red hover:bg-red/10"
                        title={`Excluir incidente ${inc.title}`}
                        aria-label={`Excluir incidente ${inc.title}`}
                        onClick={async () => {
                          if (!confirm(`Excluir incidente "${inc.title}"?`)) return;
                          const r = await deletePlatformIncidentAction(inc.id);
                          if (!r.success) setActionError(r.error);
                          else await loadTelemetry(true);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ),
                  },
                ]}
              />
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
    </MasterShell>
  );
}
