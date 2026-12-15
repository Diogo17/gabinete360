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
import { CheckCircle2 } from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listPlansAndEntitlementsAction,
  toggleTenantModuleEntitlementAction,
} from "../../lib/actions/control-plane";

interface DbPlan {
  id: string;
  plan_key: string;
  name: string;
  status: string;
  billing_period: string;
  limits: {
    description?: string;
    price_cents?: number;
    max_members?: number;
    max_citizens?: number;
    max_demands_month?: number;
    storage_gb?: number;
  };
}

interface DbModule {
  id: string;
  module_key: string;
  name: string;
  description: string | null;
  status: string;
  release_channel: string;
}

interface DbTenantRef {
  id: string;
  name: string;
  slug: string;
}

interface DbEntitlement {
  id: string;
  tenant_id: string;
  module_id: string;
  status: string;
}

export default function PlansAndModulesPage() {
  const [activeTab, setActiveTab] = useState<"plans" | "modules" | "entitlements">("plans");
  const [plans, setPlans] = useState<DbPlan[]>([]);
  const [modules, setModules] = useState<DbModule[]>([]);
  const [tenants, setTenants] = useState<DbTenantRef[]>([]);
  const [entitlements, setEntitlements] = useState<DbEntitlement[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [busyModuleId, setBusyModuleId] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listPlansAndEntitlementsAction();
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setPlans(res.data.plans as DbPlan[]);
      setModules(res.data.modules as DbModule[]);
      const tenantList = res.data.tenants as DbTenantRef[];
      setTenants(tenantList);
      setEntitlements(res.data.entitlements as DbEntitlement[]);
      if (!selectedTenantId && tenantList[0]?.id) {
        setSelectedTenantId(tenantList[0].id);
      }
    } catch {
      setLoadError("Erro ao consultar catálogo de planos e módulos.");
    } finally {
      setLoading(false);
    }
  }, [selectedTenantId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const formatPrice = (cents: number) =>
    new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(cents / 100);

  const isModuleEnabledForTenant = (tenantId: string, moduleId: string) => {
    const match = entitlements.find(
      (e) => e.tenant_id === tenantId && e.module_id === moduleId
    );
    return match?.status === "enabled";
  };

  const handleToggleModule = async (mod: DbModule) => {
    if (!selectedTenantId) return;
    const current = isModuleEnabledForTenant(selectedTenantId, mod.id);
    const next = !current;
    setBusyModuleId(mod.id);
    try {
      const res = await toggleTenantModuleEntitlementAction(
        selectedTenantId,
        mod.id,
        mod.module_key,
        next
      );
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      await loadCatalog();
      setFeedbackMessage(
        `Módulo "${mod.module_key}" ${next ? "habilitado" : "desativado"} no banco Control Plane!`
      );
      setTimeout(() => setFeedbackMessage(null), 3500);
    } finally {
      setBusyModuleId(null);
    }
  };

  const selectedTenantObj = tenants.find((t) => t.id === selectedTenantId);

  return (
    <MasterShell
      title="Gestão de Planos & Catálogo de Módulos"
      subtitle="Definição de limites comerciais e ativação granular persistida em tenant_module_entitlements"
      badgeText="Catálogo Control Plane"
    >
      <NoticeBanner variant="institutional">
        <strong>Regra de Entitlement do SaaS:</strong> No Gabinete 360°, cada inquilino possui permissões
        individuais em <code>platform_plans</code>, <code>platform_modules</code> e <code>tenant_module_entitlements</code> com auditoria.
      </NoticeBanner>

      {/* Tabs */}
      <div className="flex border-b border-line gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("plans")}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
            activeTab === "plans"
              ? "border-green text-green"
              : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Planos Comerciais ({plans.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("modules")}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
            activeTab === "modules"
              ? "border-green text-green"
              : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Módulos do Sistema ({modules.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("entitlements")}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
            activeTab === "entitlements"
              ? "border-green text-green"
              : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Ativação por Cliente (Entitlements)
        </button>
      </div>

      {loading ? (
        <SkeletonLoader variant="card" count={3} />
      ) : loadError ? (
        <ErrorState
          title="Erro ao carregar planos e módulos"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadCatalog}
        />
      ) : (
        <>
          {activeTab === "plans" && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {plans.map((plan) => (
                <Card
                  key={plan.id}
                  className={`relative flex flex-col justify-between border ${
                    plan.plan_key === "pro"
                      ? "border-green shadow-md ring-1 ring-green/20"
                      : "border-line"
                  }`}
                >
                  {plan.plan_key === "pro" && (
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                      <span className="rounded-pill bg-green px-3 py-0.5 text-[9px] font-extrabold uppercase text-white shadow-xs">
                        Mais Popular
                      </span>
                    </div>
                  )}
                  <div>
                    <CardHeader className="flex-col items-start gap-2 pb-3">
                      <span className="text-[10px] font-mono text-muted uppercase font-bold tracking-wider">
                        {plan.plan_key}
                      </span>
                      <CardTitle className="text-base font-bold font-heading">{plan.name}</CardTitle>
                      <p className="text-xs text-muted leading-snug">
                        {plan.limits?.description || "Plano oficial da plataforma Gabinete 360°"}
                      </p>
                    </CardHeader>

                    <CardContent className="space-y-4 pt-0">
                      <div className="border-t border-b border-line py-3">
                        <div className="flex items-baseline gap-1">
                          <span className="text-2xl font-extrabold font-heading text-ink">
                            {formatPrice(Number(plan.limits?.price_cents || 0))}
                          </span>
                          <span className="text-xs text-muted">/mês</span>
                        </div>
                        <span className="text-[10px] text-muted block mt-0.5">
                          Faturamento {plan.billing_period === "monthly" ? "mensal" : "anual/custom"}
                        </span>
                      </div>

                      <div className="space-y-2 text-xs">
                        <div className="text-[11px] font-bold text-ink uppercase tracking-wider">
                          Limites Operacionais:
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Usuários na Equipe:</span>
                          <span className="font-bold text-ink">{plan.limits?.max_members ?? "—"}</span>
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Cidadãos no CRM:</span>
                          <span className="font-bold text-ink">
                            {plan.limits?.max_citizens?.toLocaleString("pt-BR") ?? "—"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Demandas / Mês:</span>
                          <span className="font-bold text-ink">
                            {plan.limits?.max_demands_month?.toLocaleString("pt-BR") ?? "—"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Armazenamento:</span>
                          <span className="font-bold text-ink">{plan.limits?.storage_gb ?? "—"} GB</span>
                        </div>
                      </div>
                    </CardContent>
                  </div>

                  <div className="p-4 pt-0 border-t border-line/60 mt-4">
                    <Button
                      variant={plan.plan_key === "pro" ? "primary" : "outline"}
                      size="sm"
                      className="w-full text-xs"
                      onClick={() => setActiveTab("entitlements")}
                    >
                      Gerenciar Módulos
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {activeTab === "modules" && (
            <Card>
              <CardHeader className="flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle>Catálogo Global de Módulos (`platform_modules`)</CardTitle>
                  <p className="text-xs text-muted mt-0.5">
                    Relação de componentes funcionais do Operational Plane
                  </p>
                </div>
                <Badge variant="green" dot>Sincronizado</Badge>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <Thead>
                    <Tr>
                      <Th>Módulo</Th>
                      <Th>Chave (Key)</Th>
                      <Th>Canal</Th>
                      <Th>Status</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {modules.map((mod) => (
                      <Tr key={mod.id} className="hover:bg-paper/30 transition-colors">
                        <Td>
                          <div className="font-semibold text-xs text-ink">{mod.name}</div>
                          <div className="text-[11px] text-muted">{mod.description}</div>
                        </Td>
                        <Td className="font-mono text-xs text-muted">{mod.module_key}</Td>
                        <Td>
                          <Badge variant={mod.release_channel === "stable" ? "green" : "amber"}>
                            {mod.release_channel}
                          </Badge>
                        </Td>
                        <Td>
                          <Badge variant="green" dot>
                            {mod.status}
                          </Badge>
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </CardContent>
            </Card>
          )}

          {activeTab === "entitlements" && (
            <div className="space-y-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                      <span className="text-xs font-bold text-ink block">Selecione o Inquilino Contratante:</span>
                      <span className="text-[11px] text-muted">
                        Ative ou desative módulos em tempo real diretamente no Control Plane
                      </span>
                    </div>
                    <select
                      value={selectedTenantId}
                      onChange={(e) => setSelectedTenantId(e.target.value)}
                      className="h-10 rounded-md border border-line bg-white px-3 text-xs text-ink font-semibold focus:outline-none focus:ring-2 focus:ring-green"
                    >
                      {tenants.length === 0 ? (
                        <option value="">Nenhum tenant cadastrado</option>
                      ) : (
                        tenants.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.slug})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </CardContent>
              </Card>

              {feedbackMessage && (
                <div className="p-3 bg-mint text-green text-xs font-semibold rounded-md border border-green/20 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{feedbackMessage}</span>
                </div>
              )}

              <Card>
                <CardHeader className="flex-row items-center justify-between pb-3">
                  <div>
                    <CardTitle>
                      Entitlements de Módulos — {selectedTenantObj?.name || "Nenhum inquilino"}
                    </CardTitle>
                    <p className="text-xs text-muted mt-0.5">
                      Interruptores de habilitação persistidos em `tenant_module_entitlements`
                    </p>
                  </div>
                  <Badge variant="green" dot>
                    Sincronizado
                  </Badge>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="divide-y divide-line">
                    {modules.map((mod) => {
                      const isEnabled = selectedTenantId
                        ? isModuleEnabledForTenant(selectedTenantId, mod.id)
                        : false;

                      return (
                        <div
                          key={mod.id}
                          className="flex items-center justify-between p-4 hover:bg-paper/30 transition-colors"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-xs text-ink">{mod.name}</span>
                              {mod.release_channel === "beta" && (
                                <Badge variant="amber" className="text-[9px]">
                                  Beta
                                </Badge>
                              )}
                            </div>
                            <p className="text-[11px] text-muted">{mod.description}</p>
                          </div>

                          <div className="flex items-center gap-3">
                            <span className={`text-xs font-bold ${isEnabled ? "text-green" : "text-muted"}`}>
                              {isEnabled ? "HABILITADO" : "DESATIVADO"}
                            </span>
                            <button
                              type="button"
                              disabled={!selectedTenantId || busyModuleId === mod.id}
                              onClick={() => handleToggleModule(mod)}
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-green ${
                                isEnabled ? "bg-green" : "bg-line"
                              } ${!selectedTenantId || busyModuleId === mod.id ? "opacity-50 cursor-not-allowed" : ""}`}
                              aria-label={`Alternar ${mod.name}`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                  isEnabled ? "translate-x-5" : "translate-x-0"
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}
    </MasterShell>
  );
}
