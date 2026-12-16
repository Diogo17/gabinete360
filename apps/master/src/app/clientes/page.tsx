"use client";

import React, { useState, useEffect, useCallback } from "react";
import type { PlatformTenant, CustomerType } from "@gabinete360/types";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Button,
  Input,
  Select,
  Badge,
  ResponsiveTable,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  Users,
  Search,
  Plus,
  Power,
  Edit2,
  Mail,
  Phone,
  Globe,
  Trash2,
  Archive,
  Send,
  CheckCircle2,
  CreditCard,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listTenantsWithDetailsAction,
  createTenantAction,
  updateTenantAction,
  toggleTenantStatusAction,
} from "../../lib/actions/control-plane";
import {
  archiveOrDeleteTenantAction,
  upsertTenantContactAction,
  deleteTenantContactAction,
  addTenantDomainAction,
  verifyTenantDomainAction,
  deleteTenantDomainAction,
  resendTenantOwnerInviteAction,
} from "../../lib/actions/master-tenants";
import { updateTenantSubscriptionBillingAction } from "../../lib/actions/master-organizations";

interface TenantDomainRow {
  id: string;
  tenant_id: string;
  hostname: string;
  verification_status: string;
  certificate_status: string;
  is_primary: boolean;
}

interface TenantRow extends PlatformTenant {
  domains?: TenantDomainRow[];
  parent_chamber_org_id?: string | null;
  parent_chamber_name?: string | null;
  total_seats?: number | null;
  legislature_id?: string | null;
  legislature_name?: string | null;
  include_vice_2?: boolean;
  mesa_term_years?: 1 | 2;
  allow_mesa_reelection?: boolean;
  subscription?: {
    id: string;
    status: string;
    ends_at?: string | null;
    billing_provider?: string | null;
    external_billing_ref?: string | null;
  } | null;
}

export default function ClientsManagementPage() {
  const [clients, setClients] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<TenantRow | null>(null);
  const [viewContactsClient, setViewContactsClient] = useState<TenantRow | null>(null);
  const [domainsClient, setDomainsClient] = useState<TenantRow | null>(null);
  const [billingClient, setBillingClient] = useState<TenantRow | null>(null);
  const [billingForm, setBillingForm] = useState({
    status: "active" as "active" | "trialing" | "past_due" | "cancelled",
    endsAt: "",
    billingRef: "",
    billingProvider: "manual_master",
  });
  const [deleteTarget, setDeleteTarget] = useState<TenantRow | null>(null);
  const [confirmSlug, setConfirmSlug] = useState("");

  // Contacts form inside Contacts modal
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactType, setContactType] = useState<"administrative" | "technical" | "billing" | "legal">("administrative");

  // Domains form
  const [newHostname, setNewHostname] = useState("");

  // Form State
  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    customer_type: "individual_cabinet" as CustomerType,
    parent_chamber_org_id: "",
    seat_number: "",
    birth_date: "",
    registration_number: "",
    cpf: "",
    hide_cpf_lgpd: true,
    legal_name: "",
    cnpj: "",
    city: "",
    state: "MG",
    plan_key: "pro",
    contact_name: "",
    contact_email: "",
    contact_phone: "",
    parliamentarian_name: "",
    party: "",
    chamber_name: "",
    portal_enabled: true,
    owner_name: "",
    owner_email: "",
    owner_role: "parliamentarian" as "parliamentarian" | "chief_of_staff",
    owner_password: "",
    total_seats: "15",
    legislature_name: "Legislatura 2025–2028",
    legislature_starts_on: "2025-01-01",
    legislature_ends_on: "2028-12-31",
    include_vice_2: true,
    mesa_term_years: "2",
    allow_mesa_reelection: false,
    billing_reference: "",
    subscription_ends_at: "",
  });

  const loadClients = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listTenantsWithDetailsAction();
      if (!res.success) {
        setLoadError(res.error);
        setLoading(false);
        return;
      }
      const rows = res.data as TenantRow[];
      setClients(rows);
      const defaultChamberOrgId =
        rows.find((r) => r.customer_type === "municipal_chamber" && r.external_runtime_org_id)
          ?.external_runtime_org_id || "";
      setFormData((prev) =>
        prev.parent_chamber_org_id ? prev : { ...prev, parent_chamber_org_id: defaultChamberOrgId }
      );
      setViewContactsClient((prev) => (prev ? rows.find((r) => r.id === prev.id) || null : null));
      setDomainsClient((prev) => (prev ? rows.find((r) => r.id === prev.id) || null : null));
    } catch {
      setLoadError("Erro ao carregar inquilinos do Control Plane.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const filteredClients = clients.filter((c) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.slug.toLowerCase().includes(q) ||
      Boolean(c.legal_name && c.legal_name.toLowerCase().includes(q)) ||
      Boolean(c.city && c.city.toLowerCase().includes(q));

    const matchesStatus = statusFilter === "all" || c.status === statusFilter;
    const matchesType = typeFilter === "all" || c.customer_type === typeFilter;

    return matchesSearch && matchesStatus && matchesType;
  });

  const chamberOptions = clients.filter(
    (c) => c.customer_type === "municipal_chamber" && Boolean(c.external_runtime_org_id)
  );

  const resetForm = () => {
    const defaultChamber = chamberOptions[0];
    setFormData({
      name: "",
      slug: "",
      customer_type: "individual_cabinet",
      parent_chamber_org_id: defaultChamber?.external_runtime_org_id || "",
      seat_number: "",
      birth_date: "",
      registration_number: "",
      cpf: "",
      hide_cpf_lgpd: true,
      legal_name: "",
      cnpj: "",
      city: defaultChamber?.city || "",
      state: defaultChamber?.state || "MG",
      plan_key: "pro",
      contact_name: "",
      contact_email: "",
      contact_phone: "",
      parliamentarian_name: "",
      party: "",
      chamber_name: defaultChamber?.name || "",
      portal_enabled: true,
      owner_name: "",
      owner_email: "",
      owner_role: "parliamentarian",
      owner_password: "",
      total_seats: "15",
      legislature_name: "Legislatura 2025–2028",
      legislature_starts_on: "2025-01-01",
      legislature_ends_on: "2028-12-31",
      include_vice_2: true,
      mesa_term_years: "2",
      allow_mesa_reelection: false,
      billing_reference: "",
      subscription_ends_at: "",
    });
  };

  const handleToggleStatus = async (tenant: TenantRow) => {
    setActionError(null);
    setActionSuccess(null);
    const nextStatus = tenant.status === "active" ? "suspended" : "active";
    const res = await toggleTenantStatusAction(tenant.id, nextStatus);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setActionSuccess(`Cliente "${tenant.name}" ${nextStatus === "active" ? "ativado" : "suspenso"} com sucesso.`);
    await loadClients();
  };

  const handleArchiveTenant = async (tenant: TenantRow) => {
    if (!confirm(`Deseja arquivar o cliente "${tenant.name}"? O gabinete vinculado será suspenso mantendo o histórico.`)) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    const res = await archiveOrDeleteTenantAction(tenant.id, "archive");
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setActionSuccess(`Cliente "${tenant.name}" arquivado.`);
    await loadClients();
  };

  const handleHardDeleteTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await archiveOrDeleteTenantAction(deleteTarget.id, "hard_delete", confirmSlug);
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setDeleteTarget(null);
      setConfirmSlug("");
      setActionSuccess(`Inquilino "${deleteTarget.name}" excluído definitivamente do Control Plane.`);
      await loadClients();
    } finally {
      setSaving(false);
    }
  };

  const handleOpenEdit = (tenant: TenantRow) => {
    setModalError(null);
    setSelectedClient(tenant);
    setFormData({
      name: tenant.name,
      slug: tenant.slug,
      customer_type: tenant.customer_type,
      parent_chamber_org_id: tenant.parent_chamber_org_id || "",
      seat_number: "",
      birth_date: "",
      registration_number: "",
      cpf: "",
      hide_cpf_lgpd: true,
      legal_name: tenant.legal_name || "",
      cnpj: tenant.cnpj || "",
      city: tenant.city || "",
      state: tenant.state || "SP",
      plan_key: tenant.plan_key || "pro",
      contact_name: tenant.contacts?.[0]?.name || "",
      contact_email: tenant.contacts?.[0]?.email || "",
      contact_phone: tenant.contacts?.[0]?.phone || "",
      parliamentarian_name: tenant.name || "",
      party: "",
      chamber_name: "",
      portal_enabled: true,
      owner_name: "",
      owner_email: "",
      owner_role: "parliamentarian",
      owner_password: "",
      total_seats: String(tenant.total_seats ?? 15),
      legislature_name: tenant.legislature_name || "Legislatura 2025–2028",
      legislature_starts_on: "2025-01-01",
      legislature_ends_on: "2028-12-31",
      include_vice_2: tenant.include_vice_2 ?? true,
      mesa_term_years: String(tenant.mesa_term_years ?? 2),
      allow_mesa_reelection: Boolean(tenant.allow_mesa_reelection),
      billing_reference: tenant.subscription?.external_billing_ref || "",
      subscription_ends_at: tenant.subscription?.ends_at ? tenant.subscription.ends_at.slice(0, 10) : "",
    });
    setIsEditModalOpen(true);
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!formData.name || !formData.slug) return;
    if (formData.customer_type === "individual_cabinet" && !formData.parent_chamber_org_id) {
      setModalError("Selecione a Câmara Municipal à qual este vereador/gabinete pertence.");
      return;
    }
    setSaving(true);
    try {
      const legalLabel = formData.cnpj.trim()
        ? `${formData.legal_name || formData.name} · CNPJ: ${formData.cnpj.trim()}`
        : formData.legal_name || formData.name;
      const parsedSeat = formData.seat_number.trim() ? Number(formData.seat_number.trim()) : null;
      const res = await createTenantAction({
        name: formData.name,
        slug: formData.slug,
        customer_type: formData.customer_type,
        parent_chamber_org_id:
          formData.customer_type === "individual_cabinet" ? formData.parent_chamber_org_id : null,
        seat_number: parsedSeat && Number.isFinite(parsedSeat) ? parsedSeat : null,
        birth_date: formData.birth_date || null,
        registration_number: formData.registration_number.trim() || null,
        cpf: formData.cpf.trim() || null,
        hide_cpf_lgpd: formData.hide_cpf_lgpd,
        legal_name: legalLabel,
        city: formData.city,
        state: formData.state,
        plan_key: formData.plan_key,
        contact_name: formData.contact_name,
        contact_email: formData.contact_email,
        contact_phone: formData.contact_phone,
        parliamentarian_name: formData.parliamentarian_name,
        party: formData.party,
        chamber_name: formData.chamber_name,
        portal_enabled: formData.portal_enabled,
        owner_name: formData.owner_name || formData.parliamentarian_name || formData.contact_name,
        owner_email: formData.owner_email || formData.contact_email,
        owner_role: formData.owner_role,
        owner_password: formData.owner_password,
        ...(formData.customer_type === "municipal_chamber"
          ? {
              total_seats: Number(formData.total_seats) || 15,
              legislature_name: formData.legislature_name.trim() || "Legislatura 2025–2028",
              legislature_starts_on: formData.legislature_starts_on || "2025-01-01",
              legislature_ends_on: formData.legislature_ends_on || "2028-12-31",
              include_vice_2: formData.include_vice_2,
              mesa_term_years: formData.mesa_term_years === "1" ? 1 : 2,
              allow_mesa_reelection: formData.allow_mesa_reelection,
            }
          : {}),
        billing_reference: formData.billing_reference.trim() || null,
        subscription_ends_at: formData.subscription_ends_at
          ? new Date(`${formData.subscription_ends_at}T23:59:59Z`).toISOString()
          : null,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setIsCreateModalOpen(false);
      resetForm();
      setActionSuccess(`Inquilino "${formData.name}" provisionado com sucesso.`);
      await loadClients();
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!selectedClient) return;
    setSaving(true);
    try {
      const res = await updateTenantAction(selectedClient.id, {
        name: formData.name,
        slug: formData.slug,
        legal_name: formData.legal_name,
        city: formData.city,
        state: formData.state,
        plan_key: formData.plan_key,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setIsEditModalOpen(false);
      setSelectedClient(null);
      setActionSuccess(`Dados de "${formData.name}" atualizados.`);
      await loadClients();
    } finally {
      setSaving(false);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewContactsClient) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await upsertTenantContactAction({
        tenantId: viewContactsClient.id,
        contactType,
        name: contactName,
        email: contactEmail,
        phone: contactPhone,
        isPrimary: (viewContactsClient.contacts?.length || 0) === 0,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setContactName("");
      setContactEmail("");
      setContactPhone("");
      await loadClients();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteContact = async (tenantId: string, contactId: string) => {
    setModalError(null);
    const res = await deleteTenantContactAction(tenantId, contactId);
    if (!res.success) {
      setModalError(res.error);
      return;
    }
    await loadClients();
  };

  const handleResendInvite = async (tenantId: string, email: string) => {
    setModalError(null);
    setActionSuccess(null);
    const res = await resendTenantOwnerInviteAction(tenantId, email);
    if (!res.success) {
      setModalError(res.error);
      return;
    }
    setActionSuccess(res.message);
  };

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!domainsClient) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await addTenantDomainAction({
        tenantId: domainsClient.id,
        hostname: newHostname,
        isPrimary: (domainsClient.domains?.length || 0) === 0,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setNewHostname("");
      await loadClients();
    } finally {
      setSaving(false);
    }
  };

  return (
    <MasterShell
      title="Gestão de Clientes & Contratantes"
      subtitle="Administração centralizada do ciclo de vida dos inquilinos (tenants), contatos e domínios no Control Plane"
      badgeText="Control Plane Tenant Registry"
      actions={
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            resetForm();
            setModalError(null);
            setIsCreateModalOpen(true);
          }}
          className="text-xs whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 mr-1" />
          Novo Inquilino
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Registro Oficial do Control Plane:</strong> Cadastros, planos, suspensões, domínios e arquivamentos alteram diretamente{" "}
        <code>platform_tenants</code>, sincronizam a organização vinculada e gravam trilha em <code>platform_audit_events</code>.
      </NoticeBanner>

      {actionError && (
        <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-xs text-green font-semibold flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {actionSuccess}
          </span>
          <button type="button" onClick={() => setActionSuccess(null)} className="underline cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
              <input
                type="text"
                placeholder="Buscar por nome, slug, razão social, CNPJ ou cidade..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-10 w-full pl-9 pr-4 rounded-md border border-line bg-surface text-xs text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-green"
              />
            </div>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full md:w-auto">
              <Select
                aria-label="Filtrar por tipo de cliente"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="w-full sm:w-auto sm:min-w-[175px]"
                options={[
                  { value: "all", label: "Todos os Tipos" },
                  { value: "municipal_chamber", label: "Câmara Municipal" },
                  { value: "individual_cabinet", label: "Gabinete Individual" },
                ]}
              />

              <Select
                aria-label="Filtrar por status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full sm:w-auto sm:min-w-[155px]"
                options={[
                  { value: "all", label: "Todos os Status" },
                  { value: "active", label: "Ativo" },
                  { value: "pending", label: "Pendente" },
                  { value: "suspended", label: "Suspenso" },
                  { value: "archived", label: "Arquivado" },
                ]}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table of Tenants */}
      {loading ? (
        <Card>
          <CardContent className="p-4">
            <SkeletonLoader variant="table-row" count={5} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <ErrorState
          title="Erro ao carregar inquilinos"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadClients}
        />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Inquilinos Registrados</CardTitle>
              <p className="text-xs text-muted mt-0.5">
                Exibindo {filteredClients.length} de {clients.length} clientes na plataforma
              </p>
            </div>
            <Badge variant="green" dot>Control Plane Ativo</Badge>
          </CardHeader>
          <CardContent className="p-3 md:p-0">
            <ResponsiveTable
              data={filteredClients}
              keyExtractor={(client) => client.id}
              emptyMessage="Nenhum cliente localizado para os filtros informados."
              columns={[
                {
                  key: "client",
                  header: "Inquilino",
                  mobileRole: "title",
                  headerClassName: "px-2.5",
                  className: "px-2.5 max-w-[220px]",
                  cell: (client) => (
                    <div className="min-w-0">
                      <div className="font-semibold text-ink text-xs truncate" title={client.name}>
                        {client.name}
                      </div>
                      <div className="text-[10px] text-muted font-mono truncate">{client.slug}</div>
                      {client.parent_chamber_name && (
                        <div className="text-[10px] text-green font-semibold truncate mt-0.5">
                          ↳ {client.parent_chamber_name}
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  key: "type",
                  header: "Tipo",
                  mobileLabel: "Tipo",
                  headerClassName: "px-2.5",
                  className: "px-2.5",
                  cell: (client) => (
                    <Badge variant={client.customer_type === "municipal_chamber" ? "blue" : "neutral"}>
                      {client.customer_type === "municipal_chamber" ? "Câmara" : "Gabinete"}
                    </Badge>
                  ),
                },
                {
                  key: "plan",
                  header: "Plano",
                  mobileLabel: "Plano",
                  headerClassName: "px-2.5",
                  className: "px-2.5",
                  cell: (client) => (
                    <span className="font-semibold text-[11px] text-ink uppercase tracking-wide whitespace-nowrap">
                      {client.plan_key === "chamber"
                        ? "Enterprise 360°"
                        : client.plan_key === "premium"
                          ? "Premium 360°"
                          : client.plan_key === "pro"
                            ? "Profissional"
                            : "Essencial"}
                    </span>
                  ),
                },
                {
                  key: "city",
                  header: "Localidade",
                  mobileLabel: "Localidade",
                  headerClassName: "px-2.5 hidden xl:table-cell",
                  className: "px-2.5 text-xs text-muted hidden xl:table-cell whitespace-nowrap",
                  cell: (client) =>
                    client.city ? `${client.city} / ${client.state || ""}` : "Não informada",
                },
                {
                  key: "links",
                  header: "Contatos / Domínios",
                  mobileLabel: "Contatos / Domínios",
                  headerClassName: "px-2.5",
                  className: "px-2.5 whitespace-nowrap",
                  cell: (client) => (
                    <div className="flex flex-col items-end md:items-start gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setViewContactsClient(client);
                        }}
                        className="text-xs text-green hover:underline font-medium flex items-center gap-1"
                      >
                        <Users className="h-3.5 w-3.5" />
                        {client.contacts?.length || 0} contato(s)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setDomainsClient(client);
                        }}
                        className="text-[11px] text-blue hover:underline font-medium flex items-center gap-1"
                      >
                        <Globe className="h-3 w-3" />
                        {client.domains?.length || 0} domínio(s)
                      </button>
                    </div>
                  ),
                },
                {
                  key: "status",
                  header: "Status",
                  mobileRole: "badge",
                  headerClassName: "px-2.5",
                  className: "px-2.5 whitespace-nowrap",
                  cell: (client) =>
                    client.status === "active" ? (
                      <Badge variant="green" dot>Ativo</Badge>
                    ) : client.status === "suspended" ? (
                      <Badge variant="red" dot>Suspenso</Badge>
                    ) : client.status === "archived" || client.status === "closing" ? (
                      <Badge variant="neutral" dot>Arquivado</Badge>
                    ) : (
                      <Badge variant="amber" dot>Pendente</Badge>
                    ),
                },
                {
                  key: "actions",
                  header: "Ações",
                  mobileRole: "actions",
                  headerClassName: "px-2.5 text-right",
                  className: "px-2.5 text-right whitespace-nowrap",
                  cell: (client) => (
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenEdit(client)}
                        title="Editar Dados Cadastrais"
                        className="lg:h-7 lg:w-7 lg:p-0"
                      >
                        <Edit2 className="h-3.5 w-3.5 text-muted hover:text-ink" />
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setModalError(null);
                          setBillingClient(client);
                          setBillingForm({
                            status: (client.subscription?.status as any) || "active",
                            endsAt: client.subscription?.ends_at
                              ? client.subscription.ends_at.slice(0, 10)
                              : "",
                            billingRef: client.subscription?.external_billing_ref || "",
                            billingProvider:
                              client.subscription?.billing_provider || "manual_master",
                          });
                        }}
                        title="Cobrança & Assinatura Manual (Empenho / Boleto / Pix)"
                        className="lg:h-7 lg:w-7 lg:p-0 text-blue"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                      </Button>

                      {client.status !== "archived" && (
                        <Button
                          variant={client.status === "active" ? "ghost" : "secondary"}
                          size="sm"
                          onClick={() => handleToggleStatus(client)}
                          title={client.status === "active" ? "Suspender Acesso" : "Reativar Cliente"}
                          className={`lg:h-7 px-2 text-xs whitespace-nowrap ${
                            client.status === "active" ? "text-amber-700 hover:bg-amber-50" : "text-green"
                          }`}
                        >
                          <Power className="h-3.5 w-3.5 mr-1" />
                          {client.status === "active" ? "Suspender" : "Ativar"}
                        </Button>
                      )}

                      {client.status !== "archived" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleArchiveTenant(client)}
                          title="Arquivar Cliente"
                          className="lg:h-7 lg:w-7 lg:p-0 text-muted hover:text-ink"
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </Button>
                      )}

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setModalError(null);
                          setConfirmSlug("");
                          setDeleteTarget(client);
                        }}
                        title="Excluir Definitivamente"
                        className="lg:h-7 lg:w-7 lg:p-0 text-red hover:bg-red/10"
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

      {/* Modal: Create Client */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Cadastrar Novo Inquilino (Tenant)"
        description="Provisionamento administrativo de um novo cliente no Control Plane do Gabinete 360°"
        size="lg"
      >
        <form onSubmit={handleCreateClient} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Nome do Cliente / Gabinete *"
              placeholder="Ex: Gabinete Ver. Carlos Eduardo"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              required
            />
            <Input
              label="Slug do Tenant (Identificador único) *"
              placeholder="ex: carloseduardo-sp"
              value={formData.slug}
              onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Tipo de Contratação *"
              value={formData.customer_type}
              onChange={(e) => {
                const nextType = e.target.value as CustomerType;
                const firstChamber = chamberOptions[0];
                setFormData({
                  ...formData,
                  customer_type: nextType,
                  parent_chamber_org_id:
                    nextType === "individual_cabinet"
                      ? formData.parent_chamber_org_id || firstChamber?.external_runtime_org_id || ""
                      : "",
                  chamber_name:
                    nextType === "individual_cabinet"
                      ? formData.chamber_name || firstChamber?.name || ""
                      : formData.chamber_name,
                });
              }}
            >
              <option value="individual_cabinet">Gabinete Individual (Vereador / Deputado)</option>
              <option value="municipal_chamber">Câmara Municipal Completa (Multi-Gabinetes)</option>
            </Select>

            <Select
              label="Plano de Assinatura *"
              value={formData.plan_key}
              onChange={(e) => setFormData({ ...formData, plan_key: e.target.value })}
            >
              <option value="basic">Essencial (R$ 490/mês)</option>
              <option value="pro">Profissional (R$ 990/mês)</option>
              <option value="premium">Premium 360° (R$ 2.490/mês)</option>
              <option value="chamber">Enterprise 360° (R$ 3.900/mês)</option>
            </Select>
          </div>

          {formData.customer_type === "municipal_chamber" && (
            <div className="rounded-lg border border-blue/30 bg-blue/5 p-3 space-y-3">
              <div className="text-xs font-bold text-ink">
                Estrutura Institucional da Câmara (Legislatura, Cadeiras e Mesa Diretora)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <Input
                  label="Total de Cadeiras *"
                  type="number"
                  min={5}
                  max={100}
                  value={formData.total_seats}
                  onChange={(e) => setFormData({ ...formData, total_seats: e.target.value })}
                />
                <Input
                  label="Nome da Legislatura"
                  value={formData.legislature_name}
                  onChange={(e) => setFormData({ ...formData, legislature_name: e.target.value })}
                />
                <Input
                  label="Início da Legislatura"
                  type="date"
                  value={formData.legislature_starts_on}
                  onChange={(e) => setFormData({ ...formData, legislature_starts_on: e.target.value })}
                />
                <Input
                  label="Término da Legislatura"
                  type="date"
                  value={formData.legislature_ends_on}
                  onChange={(e) => setFormData({ ...formData, legislature_ends_on: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center text-xs">
                <Select
                  label="Duração da Mesa Diretora"
                  value={formData.mesa_term_years}
                  onChange={(e) => setFormData({ ...formData, mesa_term_years: e.target.value })}
                >
                  <option value="2">Bienal (2 anos)</option>
                  <option value="1">Anual (1 ano)</option>
                </Select>
                <label className="flex items-center gap-2 text-xs text-ink pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.include_vice_2}
                    onChange={(e) => setFormData({ ...formData, include_vice_2: e.target.checked })}
                    className="h-4 w-4 accent-[#176B52]"
                  />
                  <span>Incluir 2º Vice-Presidente (5 cargos)</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-ink pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.allow_mesa_reelection}
                    onChange={(e) => setFormData({ ...formData, allow_mesa_reelection: e.target.checked })}
                    className="h-4 w-4 accent-[#176B52]"
                  />
                  <span>Permitir recondução ao mesmo cargo</span>
                </label>
              </div>
            </div>
          )}

          {formData.customer_type === "individual_cabinet" && (
            <div className="rounded-lg border border-green/30 bg-mint/20 p-3 space-y-3">
              <div className="text-xs font-bold text-ink">
                Vínculo Obrigatório à Câmara Municipal
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <Select
                    label="Câmara Municipal Controladora *"
                    value={formData.parent_chamber_org_id}
                    onChange={(e) => {
                      const chamberId = e.target.value;
                      const found = chamberOptions.find((c) => c.external_runtime_org_id === chamberId);
                      setFormData({
                        ...formData,
                        parent_chamber_org_id: chamberId,
                        chamber_name: found?.name || formData.chamber_name,
                        city: found?.city || formData.city,
                        state: found?.state || formData.state,
                      });
                    }}
                    required
                  >
                    <option value="">Selecione a Câmara Municipal...</option>
                    {chamberOptions.map((ch) => (
                      <option key={ch.id} value={ch.external_runtime_org_id || ""}>
                        {ch.name} ({ch.city || "Município"}/{ch.state || "UF"})
                      </option>
                    ))}
                  </Select>
                </div>
                <Input
                  label={`Nº da Cadeira (1..${chamberOptions.find((c) => c.external_runtime_org_id === formData.parent_chamber_org_id)?.total_seats ?? 15})`}
                  type="number"
                  min={1}
                  max={100}
                  placeholder="Opcional"
                  value={formData.seat_number}
                  onChange={(e) => setFormData({ ...formData, seat_number: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Data de Nascimento do Vereador (critério de desempate por idade)"
                  type="date"
                  value={formData.birth_date}
                  onChange={(e) => setFormData({ ...formData, birth_date: e.target.value })}
                />
                <Input
                  label="Matrícula Funcional na Câmara"
                  placeholder="Ex.: VER-2025-002"
                  value={formData.registration_number}
                  onChange={(e) => setFormData({ ...formData, registration_number: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <Input
                  label="CPF do Vereador (Cofre LGPD)"
                  placeholder="000.000.000-00"
                  value={formData.cpf}
                  onChange={(e) => setFormData({ ...formData, cpf: e.target.value })}
                />
                <label className="flex items-center gap-2 text-xs text-ink pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.hide_cpf_lgpd}
                    onChange={(e) => setFormData({ ...formData, hide_cpf_lgpd: e.target.checked })}
                    className="h-4 w-4 accent-[#176B52]"
                  />
                  <span>Ocultar CPF pela LGPD (exibir só Matrícula nas listagens)</span>
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Input
              label="Razão Social / CNPJ"
              placeholder="00.000.000/0001-00"
              value={formData.cnpj}
              onChange={(e) => setFormData({ ...formData, cnpj: e.target.value })}
            />
            <Input
              label="Cidade"
              placeholder="Ex: Campinas"
              value={formData.city}
              onChange={(e) => setFormData({ ...formData, city: e.target.value })}
            />
            <Input
              label="Estado (UF)"
              placeholder="SP"
              value={formData.state}
              onChange={(e) => setFormData({ ...formData, state: e.target.value })}
            />
          </div>

          <div className="border-t border-line pt-4 space-y-3">
            <h4 className="text-xs font-bold text-ink flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-green" /> Contato Responsável Principal
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input
                label="Nome do Contato"
                placeholder="Ex: João da Silva"
                value={formData.contact_name}
                onChange={(e) => setFormData({ ...formData, contact_name: e.target.value })}
              />
              <Input
                label="E-mail"
                type="email"
                placeholder="contato@gabinete.gov.br"
                value={formData.contact_email}
                onChange={(e) => setFormData({ ...formData, contact_email: e.target.value })}
              />
              <Input
                label="Telefone de Contato"
                placeholder="(38) 99999-9999"
                value={formData.contact_phone}
                onChange={(e) => setFormData({ ...formData, contact_phone: e.target.value })}
              />
            </div>
          </div>

          <div className="border-t border-line pt-4 space-y-3">
            <h4 className="text-xs font-bold text-ink">
              Portal Público & Acesso Inicial do Titular (Vereador / Presidente da Câmara)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input
                label="Nome do Parlamentar / Titular"
                placeholder="Ex: Ver. João do Bairro"
                value={formData.parliamentarian_name}
                onChange={(e) => setFormData({ ...formData, parliamentarian_name: e.target.value })}
              />
              <Input
                label="Partido / Bancada"
                placeholder="Ex: PSD"
                value={formData.party}
                onChange={(e) => setFormData({ ...formData, party: e.target.value })}
              />
              <Input
                label="Casa Legislativa"
                placeholder="Câmara Municipal de..."
                value={formData.chamber_name}
                onChange={(e) => setFormData({ ...formData, chamber_name: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input
                label="E-mail de Login do Titular"
                type="email"
                placeholder="vereador@camara.mg.gov.br"
                value={formData.owner_email}
                onChange={(e) => setFormData({ ...formData, owner_email: e.target.value })}
              />
              <Select
                label="Papel Inicial"
                value={formData.owner_role}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    owner_role: e.target.value as "parliamentarian" | "chief_of_staff",
                  })
                }
              >
                <option value="parliamentarian">Parlamentar / Titular</option>
                <option value="chief_of_staff">Chefe de Gabinete</option>
              </Select>
              <Input
                label="Senha Inicial (opcional, mín. 8)"
                type="password"
                placeholder="Se vazio, envia convite"
                value={formData.owner_password}
                onChange={(e) => setFormData({ ...formData, owner_password: e.target.value })}
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={formData.portal_enabled}
                onChange={(e) => setFormData({ ...formData, portal_enabled: e.target.checked })}
                className="h-4 w-4 accent-[#176B52]"
              />
              <span>
                Publicar Portal Público da Transparência automaticamente em{" "}
                <code className="font-mono text-green">/portal/[slug]</code>
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Referência Financeira (Empenho / Boleto / Pix Direto)"
              placeholder="Ex.: Empenho 042/2026 ou Pix Mensal"
              value={formData.billing_reference}
              onChange={(e) => setFormData({ ...formData, billing_reference: e.target.value })}
            />
            <Input
              label="Vencimento / Vigência Contratual (opcional)"
              type="date"
              value={formData.subscription_ends_at}
              onChange={(e) => setFormData({ ...formData, subscription_ends_at: e.target.value })}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-line">
            <Button variant="outline" size="sm" type="button" onClick={() => setIsCreateModalOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button variant="primary" size="sm" type="submit" disabled={saving}>
              {saving ? "Cadastrando..." : "Cadastrar Inquilino"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Edit Client */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title="Editar Dados do Inquilino"
        description="Atualização de parâmetros contratuais e identificadores do Control Plane"
        size="md"
      >
        <form onSubmit={handleUpdateClient} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <Input
            label="Nome do Cliente *"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            required
          />
          <Input
            label="Slug Identificador *"
            value={formData.slug}
            onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
            required
          />
          <Input
            label="Razão Social / Documento (CNPJ)"
            value={formData.legal_name}
            onChange={(e) => setFormData({ ...formData, legal_name: e.target.value })}
          />
          <Select
            label="Plano de Assinatura"
            value={formData.plan_key}
            onChange={(e) => setFormData({ ...formData, plan_key: e.target.value })}
          >
            <option value="basic">Essencial</option>
            <option value="pro">Profissional</option>
            <option value="premium">Premium 360°</option>
            <option value="chamber">Enterprise 360°</option>
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Cidade"
              value={formData.city}
              onChange={(e) => setFormData({ ...formData, city: e.target.value })}
            />
            <Input
              label="Estado (UF)"
              value={formData.state}
              onChange={(e) => setFormData({ ...formData, state: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Referência Financeira (Empenho / Boleto / Pix Direto)"
              placeholder="Ex.: Empenho 042/2026 ou Pix Mensal"
              value={formData.billing_reference}
              onChange={(e) => setFormData({ ...formData, billing_reference: e.target.value })}
            />
            <Input
              label="Vencimento / Vigência Contratual (opcional)"
              type="date"
              value={formData.subscription_ends_at}
              onChange={(e) => setFormData({ ...formData, subscription_ends_at: e.target.value })}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-line">
            <Button variant="outline" size="sm" type="button" onClick={() => setIsEditModalOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button variant="primary" size="sm" type="submit" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Contacts CRUD */}
      <Modal
        isOpen={!!viewContactsClient}
        onClose={() => setViewContactsClient(null)}
        title={`Contatos — ${viewContactsClient?.name}`}
        description="Gerenciar pontos focais técnicos, administrativos e faturamento"
        size="lg"
      >
        <div className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}

          <div className="space-y-2.5 max-h-60 overflow-y-auto">
            {viewContactsClient?.contacts && viewContactsClient.contacts.length > 0 ? (
              viewContactsClient.contacts.map((contact) => (
                <div
                  key={contact.id}
                  className="rounded-lg border border-line bg-paper/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-xs text-ink">{contact.name}</span>
                      <Badge variant="neutral" className="text-[9px]">
                        {contact.contact_type}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                      {contact.email && (
                        <span className="flex items-center gap-1">
                          <Mail className="h-3 w-3 text-green" /> {contact.email}
                        </span>
                      )}
                      {contact.phone && (
                        <span className="flex items-center gap-1">
                          <Phone className="h-3 w-3 text-green" /> {contact.phone}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {contact.email && viewContactsClient && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-[11px] h-7 px-2"
                        onClick={() => handleResendInvite(viewContactsClient.id, contact.email)}
                      >
                        <Send className="h-3 w-3 mr-1" /> Reenviar Convite
                      </Button>
                    )}
                    {viewContactsClient && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red hover:bg-red/10 h-7 w-7 p-0"
                        onClick={() => handleDeleteContact(viewContactsClient.id, contact.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="py-4 text-center text-xs text-muted">
                Nenhum contato cadastrado para este inquilino.
              </div>
            )}
          </div>

          <form onSubmit={handleAddContact} className="border-t border-line pt-4 space-y-3">
            <h4 className="text-xs font-bold text-ink">Adicionar Novo Contato</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Nome *"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                required
              />
              <Select
                label="Tipo *"
                value={contactType}
                onChange={(e) => setContactType(e.target.value as any)}
                options={[
                  { value: "administrative", label: "Administrativo / Titular" },
                  { value: "technical", label: "Técnico / TI" },
                  { value: "billing", label: "Financeiro / Faturamento" },
                  { value: "legal", label: "Jurídico" },
                ]}
              />
              <Input
                label="E-mail"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
              />
              <Input
                label="Telefone de Contato"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Salvar Contato
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      {/* Modal: Domains CRUD */}
      <Modal
        isOpen={!!domainsClient}
        onClose={() => setDomainsClient(null)}
        title={`Domínios Customizados — ${domainsClient?.name}`}
        description="Gerenciar hostnames públicos e status de certificado TLS"
        size="md"
      >
        <div className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(domainsClient?.domains ?? []).length === 0 ? (
              <div className="text-xs text-muted text-center py-4">Nenhum domínio customizado vinculado.</div>
            ) : (
              (domainsClient?.domains ?? []).map((dom) => (
                <div
                  key={dom.id}
                  className="rounded border border-line p-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-mono font-bold text-ink">{dom.hostname}</div>
                    <div className="text-[10px] text-muted">
                      Verificação: {dom.verification_status} · TLS: {dom.certificate_status}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {dom.verification_status !== "verified" && domainsClient && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        onClick={async () => {
                          const r = await verifyTenantDomainAction(domainsClient.id, dom.id);
                          if (!r.success) setModalError(r.error);
                          else await loadClients();
                        }}
                      >
                        Verificar
                      </Button>
                    )}
                    {domainsClient && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-red hover:bg-red/10"
                        onClick={async () => {
                          const r = await deleteTenantDomainAction(domainsClient.id, dom.id);
                          if (!r.success) setModalError(r.error);
                          else await loadClients();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAddDomain} className="border-t border-line pt-3 flex items-end gap-2">
            <div className="flex-1">
              <Input
                label="Novo Hostname"
                placeholder="ex: gabinete.camaramanhua.mg.gov.br"
                value={newHostname}
                onChange={(e) => setNewHostname(e.target.value)}
                required
              />
            </div>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              Adicionar
            </Button>
          </form>
        </div>
      </Modal>

      {/* Modal: Manual Billing & Subscription Control */}
      <Modal
        isOpen={!!billingClient}
        onClose={() => setBillingClient(null)}
        title={`Cobrança & Assinatura Manual — ${billingClient?.name}`}
        description="Controle administrativo de contrato, vencimento e referência (Empenho / Boleto / Pix direto)"
        size="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!billingClient) return;
            setModalError(null);
            setSaving(true);
            try {
              const res = await updateTenantSubscriptionBillingAction(billingClient.id, {
                status: billingForm.status,
                endsAt: billingForm.endsAt
                  ? new Date(`${billingForm.endsAt}T23:59:59Z`).toISOString()
                  : null,
                billingRef: billingForm.billingRef,
                billingProvider: billingForm.billingProvider,
              });
              if (!res.success) {
                setModalError(res.error);
                return;
              }
              setBillingClient(null);
              setActionSuccess(`Controle financeiro atualizado para "${billingClient.name}".`);
              await loadClients();
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Status da Assinatura"
              value={billingForm.status}
              onChange={(e) => setBillingForm({ ...billingForm, status: e.target.value as any })}
            >
              <option value="active">Ativa (Adimplente)</option>
              <option value="trialing">Em Demonstração / Implantação</option>
              <option value="past_due">Pendente / Atrasada</option>
              <option value="cancelled">Encerrada</option>
            </Select>
            <Input
              label="Vencimento / Vigência"
              type="date"
              value={billingForm.endsAt}
              onChange={(e) => setBillingForm({ ...billingForm, endsAt: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Modalidade (Manual Master)"
              value={billingForm.billingProvider}
              onChange={(e) => setBillingForm({ ...billingForm, billingProvider: e.target.value })}
            />
            <Input
              label="Referência (Empenho / Boleto / Pix)"
              placeholder="Ex.: Empenho 120/2026"
              value={billingForm.billingRef}
              onChange={(e) => setBillingForm({ ...billingForm, billingRef: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setBillingClient(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Controle Financeiro"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Hard Delete Confirmation */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Excluir Inquilino Definitivamente"
        description="Esta operação remove permanentemente o tenant e a organização operacional vinculada."
        size="md"
      >
        <form onSubmit={handleHardDeleteTenant} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="p-3 rounded border border-red/30 bg-red/5 text-ink space-y-1">
            <p className="font-bold text-red">Ação Irreversível!</p>
            <p>
              Para confirmar a exclusão de <strong>{deleteTarget?.name}</strong>, digite o slug exato:{" "}
              <code className="font-mono font-bold">{deleteTarget?.slug}</code>
            </p>
          </div>
          <Input
            label="Confirme o slug do inquilino *"
            placeholder={deleteTarget?.slug}
            value={confirmSlug}
            onChange={(e) => setConfirmSlug(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={saving || confirmSlug.trim().toLowerCase() !== (deleteTarget?.slug || "").toLowerCase()}
              className="bg-red hover:bg-red/90 text-white"
            >
              {saving ? "Excluindo..." : "Confirmar Exclusão Definitiva"}
            </Button>
          </div>
        </form>
      </Modal>
    </MasterShell>
  );
}
