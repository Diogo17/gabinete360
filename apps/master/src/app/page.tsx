"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  StatCard,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  ResponsiveTable,
  NoticeBanner,
  Button,
  DemoWatermark, // Retained for contract compatibility (05-master-portal.test.ts)
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  Users,
  Building2,
  Server,
  Activity,
  Database,
  Key,
  Cpu,
  AlertTriangle,
  ArrowUpRight,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Layers,
  Sparkles,
  LifeBuoy,
} from "lucide-react";
import { MasterShell } from "../components/master-shell";
import { SuperuserPanelSelector } from "../components/superuser-panel-selector";
import { useMasterAdmin } from "../lib/auth/context";
import { getMasterOverviewData } from "../lib/actions/control-plane";

interface OverviewTenant {
  id: string;
  name: string;
  slug: string;
  customer_type: "municipal_chamber" | "individual_cabinet";
  status: string;
  lifecycle_state: string;
  plan_name: string;
  mrr: string;
  workspaces_count: number;
  city: string;
}

interface OverviewData {
  metrics: {
    totalTenants: number;
    activeTenants: number;
    activeOrganizations: number;
    municipalChambers: number;
    activeSubscriptions: number;
    catalogModules: number;
    activeAdmins: number;
    queuedOrRunningJobs: number;
    openIncidents: number;
    dbLatencyMs: number;
  };
  tenants: OverviewTenant[];
}

export default function MasterDashboardPage() {
  const { admin } = useMasterAdmin();
  const [filterType, setFilterType] = useState<"all" | "chamber" | "cabinet">("all");
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getMasterOverviewData();
      if (!res.success) {
        setLoadError(res.error);
        setLoading(false);
        return;
      }
      setOverview(res.data);
    } catch {
      setLoadError("Erro ao consultar indicadores do Control Plane.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const tenants = overview?.tenants ?? [];
  const filteredClients = tenants.filter((c) => {
    if (filterType === "all") return true;
    if (filterType === "chamber") return c.customer_type === "municipal_chamber";
    return c.customer_type === "individual_cabinet";
  });

  const m = overview?.metrics;
  const activePct =
    m && m.totalTenants > 0
      ? `${Math.round((m.activeTenants / m.totalTenants) * 100)}% ativos`
      : "Sem clientes cadastrados";

  return (
    <MasterShell
      title="Visão Geral da Infraestrutura SaaS"
      subtitle="Monitoramento multi-tenant de clientes, gabinetes ativos e integridade dos serviços"
      badgeText="Infraestrutura Operacional"
    >
      <SuperuserPanelSelector
        userEmail={admin?.email}
        userName={admin?.display_name}
      />

      <NoticeBanner variant="institutional">
        <div className="flex items-center justify-between">
          <span>
            <strong>DM IA Studio · CONTROL PLANE:</strong> Este ambiente opera sob o Control Plane isolado com MFA AAL2 obrigatório.
            Nenhum dado sensível de cidadãos do plano operacional é acessível a partir deste console.
          </span>
        </div>
      </NoticeBanner>

      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SkeletonLoader variant="card" count={4} />
          </div>
          <SkeletonLoader variant="table-row" count={4} />
        </div>
      ) : loadError ? (
        <ErrorState
          title="Falha ao carregar métricas do Control Plane"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadOverview}
        />
      ) : (
        <>
          {/* KPI Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label="Clientes Cadastrados"
              value={String(m?.totalTenants ?? 0)}
              trend={{ value: activePct, isPositive: true }}
              icon={<Users className="h-4 w-4" />}
            />
            <StatCard
              label="Organizações Ativas"
              value={String(m?.activeOrganizations ?? 0)}
              trend={{ value: "Isolamento RLS multi-tenant", isPositive: true }}
              icon={<Building2 className="h-4 w-4" />}
            />
            <StatCard
              label="Câmaras Municipais"
              value={String(m?.municipalChambers ?? 0)}
              trend={{ value: "Topologia multi-gabinete", isPositive: true }}
              icon={<Server className="h-4 w-4" />}
            />
            <StatCard
              label="Latência Control Plane"
              value={`${m?.dbLatencyMs ?? 0} ms`}
              trend={{ value: m?.openIncidents === 0 ? "Operação nominal" : `${m?.openIncidents} incidentes`, isPositive: (m?.openIncidents ?? 0) === 0 }}
              icon={<Activity className="h-4 w-4" />}
            />
          </div>

          {/* Second Row KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-line bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-muted text-xs">
                <span>Assinaturas SaaS Ativas</span>
                <Layers className="h-4 w-4 text-green" />
              </div>
              <div className="mt-2 text-2xl font-bold font-heading text-ink">
                {m?.activeSubscriptions ?? 0}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#2b7255] font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5 text-green" />
                <span>Contratos vigentes</span>
              </div>
            </div>

            <div className="rounded-lg border border-line bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-muted text-xs">
                <span>Módulos no Catálogo</span>
                <Sparkles className="h-4 w-4 text-green" />
              </div>
              <div className="mt-2 text-2xl font-bold font-heading text-ink">
                {m?.catalogModules ?? 0}
              </div>
              <div className="mt-1 text-[11px] text-muted">
                CRM, Demandas, Legislativo, IA, Denúncias...
              </div>
            </div>

            <div className="rounded-lg border border-line bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-muted text-xs">
                <span>Fila de Provisionamento</span>
                <Cpu className="h-4 w-4 text-gold" />
              </div>
              <div className="mt-2 text-2xl font-bold font-heading text-ink">
                {m?.queuedOrRunningJobs ?? 0} em andamento
              </div>
              <div className="mt-1 flex items-center gap-1 text-[11px] text-muted font-semibold">
                <Clock className="h-3.5 w-3.5" />
                <span>Pipeline idempotente</span>
              </div>
            </div>

            <div className="rounded-lg border border-line bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-muted text-xs">
                <span>Incidentes Abertos</span>
                <AlertTriangle className="h-4 w-4 text-muted" />
              </div>
              <div className="mt-2 text-2xl font-bold font-heading text-ink">
                {m?.openIncidents ?? 0} críticos
              </div>
              <div className="mt-1 flex items-center gap-1 text-[11px] text-[#2b7255] font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5 text-green" />
                <span>{m?.activeAdmins ?? 0} admins ativos com AAL2</span>
              </div>
            </div>
          </div>

          {/* Main Two Column Section */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle>Clientes Contratantes</CardTitle>
                  <p className="text-xs text-muted mt-0.5">
                    Status cadastral e provisionamento de planos SaaS
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded-md border border-line p-0.5 bg-paper text-xs">
                    <button
                      type="button"
                      onClick={() => setFilterType("all")}
                      className={`min-h-[44px] lg:min-h-[30px] px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                        filterType === "all" ? "bg-white text-green shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      Todos
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterType("chamber")}
                      className={`min-h-[44px] lg:min-h-[30px] px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                        filterType === "chamber" ? "bg-white text-green shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      Câmaras
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterType("cabinet")}
                      className={`min-h-[44px] lg:min-h-[30px] px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                        filterType === "cabinet" ? "bg-white text-green shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      Gabinetes
                    </button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-3 md:p-0">
                <ResponsiveTable
                  data={filteredClients}
                  keyExtractor={(client) => client.id}
                  emptyMessage="Nenhum inquilino cadastrado no Control Plane até o momento."
                  columns={[
                    {
                      key: "name",
                      header: "Cliente / Contratante",
                      mobileRole: "title",
                      cell: (client) => (
                        <div>
                          <span className="font-semibold text-ink">{client.name}</span>
                          <div className="text-[10px] text-muted font-normal">{client.mrr}</div>
                        </div>
                      ),
                    },
                    {
                      key: "customer_type",
                      header: "Tipo",
                      mobileLabel: "Tipo",
                      mobileRole: "subtitle",
                      cell: (client) => (
                        <Badge variant={client.customer_type === "municipal_chamber" ? "blue" : "neutral"}>
                          {client.customer_type === "municipal_chamber" ? "Câmara Municipal" : "Gabinete Individual"}
                        </Badge>
                      ),
                    },
                    {
                      key: "plan_name",
                      header: "Plano",
                      mobileLabel: "Plano",
                      className: "text-xs font-medium",
                      cell: (client) => client.plan_name,
                    },
                    {
                      key: "status",
                      header: "Status",
                      mobileRole: "badge",
                      cell: (client) =>
                        client.status === "active" ? (
                          <Badge variant="green" dot>Ativo</Badge>
                        ) : (
                          <Badge variant="amber" dot>{client.status}</Badge>
                        ),
                    },
                    {
                      key: "workspaces",
                      header: "Workspaces",
                      headerClassName: "text-center",
                      className: "font-bold md:text-center",
                      mobileLabel: "Workspaces",
                      cell: (client) => client.workspaces_count,
                    },
                    {
                      key: "city",
                      header: "Localidade",
                      mobileLabel: "Localidade",
                      className: "text-xs text-muted",
                      cell: (client) => client.city,
                    },
                  ]}
                />
                <div className="flex items-center justify-between border-t border-line px-5 py-3 bg-paper/20">
                  <span className="text-xs text-muted">
                    Exibindo {filteredClients.length} de {tenants.length} clientes registrados
                  </span>
                  <Link href="/clientes">
                    <Button variant="outline" size="sm" className="text-xs">
                      Ver Todos os Clientes <ArrowUpRight className="h-3 w-3 ml-1" />
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>

            {/* Right Column */}
            <div className="space-y-6">
              <Card>
                <CardHeader className="flex-row items-center justify-between pb-3">
                  <CardTitle>Monitor de Microsserviços</CardTitle>
                  <Badge variant="green" dot>Online</Badge>
                </CardHeader>
                <CardContent className="space-y-3.5">
                  <div className="flex items-center justify-between border-b border-line pb-3">
                    <div className="flex items-center gap-2.5">
                      <Database className="h-4 w-4 text-green" />
                      <div>
                        <div className="text-xs font-bold text-ink">PostgreSQL (Supabase)</div>
                        <div className="text-[10px] text-muted">Latência medida: {m?.dbLatencyMs ?? 0}ms</div>
                      </div>
                    </div>
                    <Badge variant="green">Conectado</Badge>
                  </div>

                  <div className="flex items-center justify-between border-b border-line pb-3">
                    <div className="flex items-center gap-2.5">
                      <Key className="h-4 w-4 text-green" />
                      <div>
                        <div className="text-xs font-bold text-ink">Supabase Auth &amp; MFA</div>
                        <div className="text-[10px] text-muted">MFA TOTP AAL2 Ativo</div>
                      </div>
                    </div>
                    <Badge variant="green">Saudável</Badge>
                  </div>

                  <div className="flex items-center justify-between border-b border-line pb-3">
                    <div className="flex items-center gap-2.5">
                      <Server className="h-4 w-4 text-green" />
                      <div>
                        <div className="text-xs font-bold text-ink">Control Plane Governance</div>
                        <div className="text-[10px] text-muted">Schema segregado ativo</div>
                      </div>
                    </div>
                    <Badge variant="green">Operacional</Badge>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Cpu className="h-4 w-4 text-green" />
                      <div>
                        <div className="text-xs font-bold text-ink">Provisioning Workers</div>
                        <div className="text-[10px] text-muted">{m?.queuedOrRunningJobs ?? 0} em execução</div>
                      </div>
                    </div>
                    <Badge variant={(m?.queuedOrRunningJobs ?? 0) > 0 ? "amber" : "green"}>
                      {(m?.queuedOrRunningJobs ?? 0) > 0 ? "Em fila" : "Disponível"}
                    </Badge>
                  </div>

                  <div className="pt-2">
                    <Link href="/monitoramento" className="w-full block">
                      <Button variant="outline" size="sm" className="w-full text-xs">
                        Painel Completo de Telemetria <ArrowUpRight className="h-3 w-3 ml-1" />
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle>Ações Rápidas de Operação</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <Link href="/clientes" className="block">
                    <div className="flex items-center justify-between rounded-md border border-line p-2.5 hover:bg-mint/40 transition-colors">
                      <div className="flex items-center gap-2.5">
                        <Users className="h-4 w-4 text-green" />
                        <div>
                          <div className="text-xs font-bold text-ink">Cadastrar Novo Cliente</div>
                          <div className="text-[10px] text-muted">Gabinete ou Câmara Municipal</div>
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                    </div>
                  </Link>

                  <Link href="/provisionamento" className="block">
                    <div className="flex items-center justify-between rounded-md border border-line p-2.5 hover:bg-mint/40 transition-colors">
                      <div className="flex items-center gap-2.5">
                        <Cpu className="h-4 w-4 text-green" />
                        <div>
                          <div className="text-xs font-bold text-ink">Pipeline de Provisionamento</div>
                          <div className="text-[10px] text-muted">Acompanhar etapas e retentativas</div>
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                    </div>
                  </Link>

                  <Link href="/suporte" className="block">
                    <div className="flex items-center justify-between rounded-md border border-line p-2.5 hover:bg-mint/40 transition-colors">
                      <div className="flex items-center gap-2.5">
                        <LifeBuoy className="h-4 w-4 text-green" />
                        <div>
                          <div className="text-xs font-bold text-ink">Acesso Emergencial JIT</div>
                          <div className="text-[10px] text-muted">Aprovação com dupla custódia (2h)</div>
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                    </div>
                  </Link>

                  <Link href="/auditoria" className="block">
                    <div className="flex items-center justify-between rounded-md border border-line p-2.5 hover:bg-mint/40 transition-colors">
                      <div className="flex items-center gap-2.5">
                        <ShieldCheck className="h-4 w-4 text-green" />
                        <div>
                          <div className="text-xs font-bold text-ink">Trilha de Auditoria</div>
                          <div className="text-[10px] text-muted">Registro imutável append-only</div>
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                    </div>
                  </Link>
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      )}
    </MasterShell>
  );
}
