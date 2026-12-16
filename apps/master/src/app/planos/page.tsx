"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Input,
  Select,
  Modal,
  ResponsiveTable,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import { CheckCircle2, Plus, Edit2, Trash2, RefreshCw } from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listPlansAndEntitlementsAction,
  toggleTenantModuleEntitlementAction,
} from "../../lib/actions/control-plane";
import {
  upsertPlatformPlanAction,
  deletePlatformPlanAction,
  upsertPlatformModuleAction,
  deletePlatformModuleAction,
  togglePlanModuleDefaultAction,
  propagatePlanMatrixToTenantsAction,
} from "../../lib/actions/master-catalog";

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

interface DbPlanModule {
  plan_id: string;
  module_id: string;
  default_enabled: boolean;
}

export default function PlansAndModulesPage() {
  const [activeTab, setActiveTab] = useState<"plans" | "modules" | "entitlements" | "matrix">("plans");
  const [plans, setPlans] = useState<DbPlan[]>([]);
  const [modules, setModules] = useState<DbModule[]>([]);
  const [tenants, setTenants] = useState<DbTenantRef[]>([]);
  const [entitlements, setEntitlements] = useState<DbEntitlement[]>([]);
  const [planModules, setPlanModules] = useState<DbPlanModule[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string>("");
  const selectedTenantIdRef = useRef("");
  selectedTenantIdRef.current = selectedTenantId;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [busyModuleId, setBusyModuleId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Plan Modal
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    id: "",
    plan_key: "",
    name: "",
    billing_period: "monthly" as "monthly" | "annual" | "custom",
    status: "active" as "active" | "retired",
    description: "",
    price_reais: 990,
    max_members: 15,
    max_citizens: 10000,
    max_demands_month: 1000,
    storage_gb: 25,
  });

  // Module Modal
  const [moduleModalOpen, setModuleModalOpen] = useState(false);
  const [moduleForm, setModuleForm] = useState({
    id: "",
    module_key: "",
    name: "",
    description: "",
    status: "active" as "active" | "inactive" | "retired",
    release_channel: "stable" as "stable" | "beta" | "internal",
  });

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
      setPlanModules((res.data.planModules ?? []) as DbPlanModule[]);
      if (!selectedTenantIdRef.current && tenantList[0]?.id) {
        setSelectedTenantId(tenantList[0].id);
      }
    } catch {
      setLoadError("Erro ao consultar catálogo de planos e módulos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const formatPrice = (cents: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

  const isModuleEnabledForTenant = (tenantId: string, moduleId: string) => {
    const match = entitlements.find((e) => e.tenant_id === tenantId && e.module_id === moduleId);
    return match?.status === "enabled";
  };

  const handleToggleModule = async (mod: DbModule) => {
    if (!selectedTenantId) return;
    setActionError(null);
    const current = isModuleEnabledForTenant(selectedTenantId, mod.id);
    const next = !current;
    setBusyModuleId(mod.id);
    try {
      const res = await toggleTenantModuleEntitlementAction(selectedTenantId, mod.id, mod.module_key, next);
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      await loadCatalog();
      setFeedbackMessage(`Módulo "${mod.module_key}" ${next ? "habilitado" : "desativado"} no Control Plane!`);
      setTimeout(() => setFeedbackMessage(null), 3500);
    } finally {
      setBusyModuleId(null);
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      const res = await upsertPlatformPlanAction({
        id: planForm.id || undefined,
        plan_key: planForm.plan_key,
        name: planForm.name,
        billing_period: planForm.billing_period,
        status: planForm.status,
        description: planForm.description,
        price_reais: planForm.price_reais,
        max_members: planForm.max_members,
        max_citizens: planForm.max_citizens,
        max_demands_month: planForm.max_demands_month,
        storage_gb: planForm.storage_gb,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setPlanModalOpen(false);
      setFeedbackMessage("Plano salvo no catálogo do Control Plane.");
      await loadCatalog();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      const res = await upsertPlatformModuleAction({
        id: moduleForm.id || undefined,
        module_key: moduleForm.module_key,
        name: moduleForm.name,
        description: moduleForm.description,
        status: moduleForm.status,
        release_channel: moduleForm.release_channel,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setModuleModalOpen(false);
      setFeedbackMessage("Módulo salvo no catálogo.");
      await loadCatalog();
    } finally {
      setSaving(false);
    }
  };

  const selectedTenantObj = tenants.find((t) => t.id === selectedTenantId);

  return (
    <MasterShell
      title="Gestão de Planos & Catálogo de Módulos"
      subtitle="CRUD completo de planos comerciais, catálogo de módulos, matriz padrão e entitlements por cliente"
      badgeText="Catálogo Control Plane"
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="text-xs whitespace-nowrap"
            onClick={() => {
              setModalError(null);
              setModuleForm({
                id: "",
                module_key: "",
                name: "",
                description: "",
                status: "active",
                release_channel: "stable",
              });
              setModuleModalOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 mr-1" /> Novo Módulo
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="text-xs whitespace-nowrap"
            onClick={() => {
              setModalError(null);
              setPlanForm({
                id: "",
                plan_key: "",
                name: "",
                billing_period: "monthly",
                status: "active",
                description: "",
                price_reais: 990,
                max_members: 15,
                max_citizens: 10000,
                max_demands_month: 1000,
                storage_gb: 25,
              });
              setPlanModalOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 mr-1" /> Novo Plano
          </Button>
        </div>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Regra de Entitlement do SaaS:</strong> Gerencie planos (<code>platform_plans</code>), catálogo de módulos (<code>platform_modules</code>), matriz padrão (<code>platform_plan_modules</code>) e ativação por inquilino.
      </NoticeBanner>

      {actionError && (
        <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {feedbackMessage && (
        <div className="p-3 bg-mint/40 text-green text-xs font-semibold rounded-md border border-green/30 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {feedbackMessage}
          </span>
          <button type="button" onClick={() => setFeedbackMessage(null)} className="underline cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap border-b border-line gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("plans")}
          className={`min-h-[44px] lg:min-h-[36px] px-4 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "plans" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Planos Comerciais ({plans.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("modules")}
          className={`min-h-[44px] lg:min-h-[36px] px-4 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "modules" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Módulos ({modules.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("matrix")}
          className={`min-h-[44px] lg:min-h-[36px] px-4 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "matrix" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Matriz Plano × Módulo
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("entitlements")}
          className={`min-h-[44px] lg:min-h-[36px] px-4 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "entitlements" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Ativação por Cliente
        </button>
      </div>

      {loading ? (
        <SkeletonLoader variant="card" count={3} />
      ) : loadError ? (
        <ErrorState title="Erro ao carregar planos e módulos" message={loadError} retryLabel="Tentar novamente" onRetry={loadCatalog} />
      ) : (
        <>
          {activeTab === "plans" && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {plans.map((plan) => (
                <Card
                  key={plan.id}
                  className={`relative flex flex-col justify-between border ${
                    plan.plan_key === "pro" ? "border-green shadow-md ring-1 ring-green/20" : "border-line"
                  }`}
                >
                  <div>
                    <CardHeader className="flex-col items-start gap-2 pb-3">
                      <div className="flex items-center justify-between w-full">
                        <span className="text-[10px] font-mono text-muted uppercase font-bold tracking-wider">
                          {plan.plan_key}
                        </span>
                        <Badge variant={plan.status === "active" ? "green" : "neutral"}>
                          {plan.status === "active" ? "Ativo" : plan.status === "retired" ? "Descontinuado" : plan.status}
                        </Badge>
                      </div>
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
                        <div className="flex items-center justify-between text-muted">
                          <span>Usuários na Equipe:</span>
                          <span className="font-bold text-ink">{plan.limits?.max_members ?? "—"}</span>
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Cidadãos no CRM:</span>
                          <span className="font-bold text-ink">{plan.limits?.max_citizens?.toLocaleString("pt-BR") ?? "—"}</span>
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Demandas / Mês:</span>
                          <span className="font-bold text-ink">{plan.limits?.max_demands_month?.toLocaleString("pt-BR") ?? "—"}</span>
                        </div>
                        <div className="flex items-center justify-between text-muted">
                          <span>Armazenamento:</span>
                          <span className="font-bold text-ink">{plan.limits?.storage_gb ?? "—"} GB</span>
                        </div>
                      </div>
                    </CardContent>
                  </div>

                  <div className="p-4 pt-3 border-t border-line/60 flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 text-xs"
                      onClick={() => {
                        setModalError(null);
                        setPlanForm({
                          id: plan.id,
                          plan_key: plan.plan_key,
                          name: plan.name,
                          billing_period: (plan.billing_period as any) || "monthly",
                          status: (plan.status as any) || "active",
                          description: plan.limits?.description || "",
                          price_reais: Math.round(Number(plan.limits?.price_cents || 0) / 100),
                          max_members: Number(plan.limits?.max_members || 5),
                          max_citizens: Number(plan.limits?.max_citizens || 1000),
                          max_demands_month: Number(plan.limits?.max_demands_month || 200),
                          storage_gb: Number(plan.limits?.storage_gb || 5),
                        });
                        setPlanModalOpen(true);
                      }}
                    >
                      <Edit2 className="h-3.5 w-3.5 mr-1" /> Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Remover Plano"
                      aria-label={`Remover plano ${plan.name}`}
                      className="text-red hover:bg-red/10 px-2"
                      onClick={async () => {
                        if (!confirm(`Remover o plano "${plan.name}"?`)) return;
                        const r = await deletePlatformPlanAction(plan.id);
                        if (!r.success) setActionError(r.error);
                        else await loadCatalog();
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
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
                  <CardTitle>Catálogo Global de Módulos (platform_modules)</CardTitle>
                  <p className="text-xs text-muted mt-0.5">Relação de componentes funcionais do Operational Plane</p>
                </div>
                <Badge variant="green" dot>Sincronizado</Badge>
              </CardHeader>
              <CardContent className="p-3 md:p-0">
                <ResponsiveTable
                  data={modules}
                  keyExtractor={(mod) => mod.id}
                  emptyMessage="Nenhum módulo cadastrado no catálogo."
                  columns={[
                    {
                      key: "name",
                      header: "Módulo",
                      mobileRole: "title",
                      cell: (mod) => (
                        <div>
                          <div className="font-semibold text-xs text-ink">{mod.name}</div>
                          <div className="text-[11px] text-muted">{mod.description}</div>
                        </div>
                      ),
                    },
                    {
                      key: "module_key",
                      header: "Chave (Key)",
                      mobileLabel: "Chave",
                      mobileRole: "subtitle",
                      className: "font-mono text-xs text-muted",
                      cell: (mod) => mod.module_key,
                    },
                    {
                      key: "release_channel",
                      header: "Canal",
                      mobileLabel: "Canal",
                      cell: (mod) => (
                        <Badge variant={mod.release_channel === "stable" ? "green" : "amber"}>
                          {mod.release_channel === "stable" ? "Estável" : mod.release_channel === "beta" ? "Beta" : "Interno"}
                        </Badge>
                      ),
                    },
                    {
                      key: "status",
                      header: "Status",
                      mobileRole: "badge",
                      cell: (mod) => (
                        <Badge variant={mod.status === "active" ? "green" : "neutral"} dot>
                          {mod.status === "active" ? "Ativo" : mod.status === "inactive" ? "Inativo" : "Descontinuado"}
                        </Badge>
                      ),
                    },
                    {
                      key: "actions",
                      header: "Ações",
                      headerClassName: "text-right",
                      className: "text-right",
                      mobileRole: "actions",
                      cell: (mod) => (
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Editar Módulo"
                            aria-label={`Editar módulo ${mod.name}`}
                            className="min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0"
                            onClick={() => {
                              setModalError(null);
                              setModuleForm({
                                id: mod.id,
                                module_key: mod.module_key,
                                name: mod.name,
                                description: mod.description || "",
                                status: (mod.status as any) || "active",
                                release_channel: (mod.release_channel as any) || "stable",
                              });
                              setModuleModalOpen(true);
                            }}
                          >
                            <Edit2 className="h-3.5 w-3.5 text-muted" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Remover Módulo"
                            aria-label={`Remover módulo ${mod.name}`}
                            className="min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0 text-red hover:bg-red/10"
                            onClick={async () => {
                              if (!confirm(`Remover módulo "${mod.name}"?`)) return;
                              const r = await deletePlatformModuleAction(mod.id);
                              if (!r.success) setActionError(r.error);
                              else await loadCatalog();
                            }}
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

          {activeTab === "matrix" && (
            <Card>
              <CardHeader className="pb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>Matriz Padrão Plano × Módulo (platform_plan_modules)</CardTitle>
                  <p className="text-xs text-muted mt-0.5">
                    Defina quais módulos vêm habilitados por padrão em cada plano e propague aos inquilinos ativos.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {plans.map((p) => (
                    <Button
                      key={`prop-${p.id}`}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyModuleId === `prop:${p.id}`}
                      onClick={async () => {
                        setActionError(null);
                        setBusyModuleId(`prop:${p.id}`);
                        try {
                          const r = await propagatePlanMatrixToTenantsAction(p.id);
                          if (!r.success) setActionError(r.error);
                          else await loadCatalog();
                        } finally {
                          setBusyModuleId(null);
                        }
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                      {busyModuleId === `prop:${p.id}` ? "Sincronizando..." : `Propagar ${p.name}`}
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="p-3 md:p-0">
                <ResponsiveTable
                  data={modules}
                  keyExtractor={(mod) => `matrix-${mod.id}`}
                  emptyMessage="Nenhum módulo cadastrado para compor a matriz."
                  columns={[
                    {
                      key: "module",
                      header: "Módulo",
                      mobileRole: "title",
                      cell: (mod) => (
                        <div>
                          <div className="font-semibold text-xs text-ink">{mod.name}</div>
                          <div className="text-[10px] font-mono text-muted">{mod.module_key}</div>
                        </div>
                      ),
                    },
                    ...plans.map((p) => ({
                      key: p.id,
                      header: p.name,
                      headerClassName: "text-center",
                      className: "md:text-center",
                      mobileLabel: p.name,
                      cell: (mod: DbModule) => {
                        const enabled = planModules.some(
                          (pm) => pm.plan_id === p.id && pm.module_id === mod.id && pm.default_enabled
                        );
                        return (
                          <input
                            type="checkbox"
                            aria-label={`${mod.name} padrão em ${p.name}`}
                            checked={enabled}
                            onChange={async (e) => {
                              const r = await togglePlanModuleDefaultAction(p.id, mod.id, e.target.checked);
                              if (!r.success) setActionError(r.error);
                              else await loadCatalog();
                            }}
                            className="h-5 w-5 lg:h-4 lg:w-4 accent-green cursor-pointer"
                          />
                        );
                      },
                    })),
                  ]}
                />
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
                      <span className="text-[11px] text-muted">Ative ou desative módulos por cliente diretamente</span>
                    </div>
                    <Select
                      aria-label="Inquilino para gerenciar módulos"
                      value={selectedTenantId}
                      onChange={(e) => setSelectedTenantId(e.target.value)}
                      className="w-full sm:w-auto sm:min-w-[260px]"
                    >
                      {tenants.length === 0 ? (
                        <option value="">Nenhum tenant cadastrado</option>
                      ) : (
                        tenants.map((t) => (
                          <option key={t.id} value={t.id}>{t.name} ({t.slug})</option>
                        ))
                      )}
                    </Select>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex-row items-center justify-between pb-3">
                  <div>
                    <CardTitle>Entitlements de Módulos — {selectedTenantObj?.name || "Nenhum inquilino"}</CardTitle>
                    <p className="text-xs text-muted mt-0.5">Controle em tempo real aplicado aos painéis dos clientes</p>
                  </div>
                  <Badge variant="green" dot>Sincronizado</Badge>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="divide-y divide-line">
                    {modules.map((mod) => {
                      const isEnabled = selectedTenantId ? isModuleEnabledForTenant(selectedTenantId, mod.id) : false;
                      return (
                        <div key={mod.id} className="flex items-center justify-between p-4 hover:bg-paper/30 transition-colors">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-xs text-ink">{mod.name}</span>
                              {mod.release_channel === "beta" && <Badge variant="amber" className="text-[9px]">Beta</Badge>}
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

      {/* Modal: Plan Create/Edit */}
      <Modal
        isOpen={planModalOpen}
        onClose={() => setPlanModalOpen(false)}
        title={planForm.id ? `Editar Plano: ${planForm.name}` : "Novo Plano Comercial"}
        size="lg"
      >
        <form onSubmit={handleSavePlan} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              label="Chave (plan_key) *"
              value={planForm.plan_key}
              onChange={(e) => setPlanForm({ ...planForm, plan_key: e.target.value })}
              disabled={Boolean(planForm.id)}
              required
            />
            <Input
              label="Nome do Plano *"
              value={planForm.name}
              onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Select
              label="Ciclo"
              value={planForm.billing_period}
              onChange={(e) => setPlanForm({ ...planForm, billing_period: e.target.value as any })}
              options={[
                { value: "monthly", label: "Mensal" },
                { value: "annual", label: "Anual" },
                { value: "custom", label: "Personalizado" },
              ]}
            />
            <Select
              label="Status"
              value={planForm.status}
              onChange={(e) => setPlanForm({ ...planForm, status: e.target.value as any })}
              options={[
                { value: "active", label: "Ativo" },
                { value: "retired", label: "Descontinuado (Retired)" },
              ]}
            />
            <Input
              label="Valor Mensal (R$) *"
              type="number"
              value={String(planForm.price_reais)}
              onChange={(e) => setPlanForm({ ...planForm, price_reais: Number(e.target.value) })}
              required
            />
          </div>
          <Input
            label="Descrição"
            value={planForm.description}
            onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
          />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Input
              label="Máx. Membros"
              type="number"
              value={String(planForm.max_members)}
              onChange={(e) => setPlanForm({ ...planForm, max_members: Number(e.target.value) })}
            />
            <Input
              label="Máx. Cidadãos"
              type="number"
              value={String(planForm.max_citizens)}
              onChange={(e) => setPlanForm({ ...planForm, max_citizens: Number(e.target.value) })}
            />
            <Input
              label="Demandas / Mês"
              type="number"
              value={String(planForm.max_demands_month)}
              onChange={(e) => setPlanForm({ ...planForm, max_demands_month: Number(e.target.value) })}
            />
            <Input
              label="Storage (GB)"
              type="number"
              value={String(planForm.storage_gb)}
              onChange={(e) => setPlanForm({ ...planForm, storage_gb: Number(e.target.value) })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setPlanModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Plano"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Module Create/Edit */}
      <Modal
        isOpen={moduleModalOpen}
        onClose={() => setModuleModalOpen(false)}
        title={moduleForm.id ? `Editar Módulo: ${moduleForm.name}` : "Novo Módulo de Sistema"}
        size="md"
      >
        <form onSubmit={handleSaveModule} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <Input
            label="Chave (module_key) *"
            value={moduleForm.module_key}
            onChange={(e) => setModuleForm({ ...moduleForm, module_key: e.target.value })}
            disabled={Boolean(moduleForm.id)}
            required
          />
          <Input
            label="Nome do Módulo *"
            value={moduleForm.name}
            onChange={(e) => setModuleForm({ ...moduleForm, name: e.target.value })}
            required
          />
          <Input
            label="Descrição"
            value={moduleForm.description}
            onChange={(e) => setModuleForm({ ...moduleForm, description: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Canal de Lançamento"
              value={moduleForm.release_channel}
              onChange={(e) => setModuleForm({ ...moduleForm, release_channel: e.target.value as any })}
              options={[
                { value: "stable", label: "Estável" },
                { value: "beta", label: "Beta" },
                { value: "internal", label: "Interno" },
              ]}
            />
            <Select
              label="Status"
              value={moduleForm.status}
              onChange={(e) => setModuleForm({ ...moduleForm, status: e.target.value as any })}
              options={[
                { value: "active", label: "Ativo" },
                { value: "inactive", label: "Inativo" },
                { value: "retired", label: "Descontinuado" },
              ]}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setModuleModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Módulo"}
            </Button>
          </div>
        </form>
      </Modal>
    </MasterShell>
  );
}
