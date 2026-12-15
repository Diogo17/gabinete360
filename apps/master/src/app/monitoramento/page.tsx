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
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { getMonitoringTelemetryAction } from "../../lib/actions/control-plane";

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
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastHeartbeat, setLastHeartbeat] = useState<string>("—");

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
      title="Monitoramento & Saúde da Infraestrutura"
      subtitle="Sondagem real de latência dos bancos Operational/Control Plane, Auth MFA e incidentes registrados"
      badgeText="Telemetria em Tempo Real"
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => loadTelemetry(true)}
          disabled={isRefreshing || loading}
          className="text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isRefreshing ? "animate-spin" : ""}`} />
          {isRefreshing ? "Sondando Serviços..." : "Atualizar Telemetria"}
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Sondagem Real no Servidor:</strong> Cada atualização mede o tempo de resposta em milissegundos contra o PostgreSQL operacional, schema Control Plane, Supabase Auth Admin API e `platform_incidents`.
      </NoticeBanner>

      {loading ? (
        <div className="space-y-4">
          <SkeletonLoader variant="card" count={3} />
          <SkeletonLoader variant="table-row" count={3} />
        </div>
      ) : loadError ? (
        <ErrorState
          title="Falha na sondagem de telemetria"
          message={loadError}
          retryLabel="Sondar Novamente"
          onRetry={() => loadTelemetry(false)}
        />
      ) : (
        <>
          <div className="rounded-lg border border-line bg-white p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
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
              <div className="text-center md:text-left">
                <span className="text-[10px] uppercase font-bold text-muted block">Serviços Monitorados</span>
                <span className="text-xl font-bold font-heading text-green">{services.length}</span>
              </div>
              <div className="text-center md:text-left">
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
                    <div className="p-2 rounded-md bg-paper border border-line">
                      {getServiceIcon(svc.iconType)}
                    </div>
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
                  <p className="text-[11px] text-muted leading-tight border-b border-line pb-2.5">
                    {svc.details}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded bg-paper/50 p-2 border border-line/60">
                      <span className="text-[10px] text-muted block">Latência Real:</span>
                      <span className="font-bold text-ink flex items-center gap-1">
                        <Wifi className="h-3 w-3 text-green" /> {svc.latency_ms} ms
                      </span>
                    </div>
                    <div className="rounded bg-paper/50 p-2 border border-line/60">
                      <span className="text-[10px] text-muted block">Checagem:</span>
                      <span className="font-bold text-ink">
                        {new Date(svc.last_checked).toLocaleTimeString("pt-BR")}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Incident History Section */}
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Histórico de Incidentes &amp; Manutenções (`platform_incidents`)</CardTitle>
                <p className="text-xs text-muted mt-0.5">
                  Registro oficial de ocorrências registradas no Control Plane
                </p>
              </div>
              <Badge variant="neutral">{incidents.length} registro(s)</Badge>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <Thead>
                  <Tr>
                    <Th>Incidente / Título</Th>
                    <Th>Severidade</Th>
                    <Th>Abertura</Th>
                    <Th>Resolução</Th>
                    <Th>Status</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {incidents.length === 0 ? (
                    <Tr>
                      <Td colSpan={5} className="text-center py-8 text-xs text-muted">
                        Nenhum incidente registrado na plataforma.
                      </Td>
                    </Tr>
                  ) : (
                    incidents.map((inc) => (
                      <Tr key={inc.id} className="hover:bg-paper/30 transition-colors">
                        <Td>
                          <div className="font-semibold text-xs text-ink">{inc.title}</div>
                          <div className="text-[11px] text-muted mt-0.5">{inc.summary}</div>
                        </Td>
                        <Td>
                          <Badge variant="neutral" className="text-[9px] uppercase">
                            {inc.severity}
                          </Badge>
                        </Td>
                        <Td className="text-xs text-muted">
                          {new Date(inc.opened_at).toLocaleString("pt-BR")}
                        </Td>
                        <Td className="text-xs text-muted">
                          {inc.resolved_at ? new Date(inc.resolved_at).toLocaleString("pt-BR") : "Em aberto"}
                        </Td>
                        <Td>
                          <Badge variant={inc.status === "resolved" || inc.status === "closed" ? "green" : "amber"} dot>
                            {inc.status}
                          </Badge>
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
    </MasterShell>
  );
}
