"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardContent,
  Badge,
  ResponsiveTable,
  Button,
  Input,
  Select,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
  EmptyState,
} from "@gabinete360/ui";
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Search,
  Server,
  FolderTree,
  Plus,
  Edit2,
  Trash2,
  Users,
  Power,
  KeyRound,
  CheckCircle2,
  Globe,
  ExternalLink,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { listOrganizationsTopologyAction } from "../../lib/actions/control-plane";
import { upsertConnectionConfig } from "../../lib/actions/connections";
import {
  archiveOrDeleteOrganizationAction,
  upsertWorkspaceAction,
  deleteWorkspaceAction,
  upsertDepartmentAction,
  deleteDepartmentAction,
  listOrganizationMembersAction,
  addOrInviteClientMemberAction,
  updateClientMemberAction,
  removeClientMemberAction,
  sendClientPasswordResetAction,
  getOrganizationPortalProfileAction,
  upsertOrganizationPortalProfileAction,
  updateChamberStructureAction,
} from "../../lib/actions/master-organizations";

interface OrganizationTreeItem {
  id: string;
  platformTenantId?: string | null;
  parentChamberOrgId?: string | null;
  parentChamberName?: string | null;
  legislatureId?: string | null;
  legislatureName?: string | null;
  legislatureStartsOn?: string | null;
  legislatureEndsOn?: string | null;
  linkedCouncilorsCount?: number;
  totalSeats?: number | null;
  includeVice2?: boolean;
  mesaTermYears?: 1 | 2;
  allowMesaReelection?: boolean;
  activePresidentName?: string | null;
  scheduledNextPresidentLabel?: string | null;
  name: string;
  kind: "chamber" | "individual";
  slug: string;
  city: string;
  state: string;
  parliamentarianName?: string;
  description?: string;
  avatarUrl?: string;
  agendaSyncUrl?: string;
  portalSlug?: string;
  portalEnabled?: boolean;
  portalConfigured?: boolean;
  party?: string;
  status: "active" | "provisioning" | "suspended";
  runtimeRef: string;
  cabinetsCount: number;
  membersTotal?: number;
  departments?: {
    id: string;
    workspace_id: string;
    name: string;
    kind: string;
    status: string;
  }[];
  workspaces: {
    id: string;
    name: string;
    kind: "cabinet" | "committee" | "leadership" | "presidency";
    parliamentarian?: string;
    membersCount: number;
    activeModulesCount: number;
    status: "active" | "setup";
  }[];
}

interface OrgMemberRow {
  id: string;
  organization_id: string;
  user_id: string;
  role: string;
  status: string;
  display_name: string;
  institutional_role: string;
  phone: string;
  email: string;
  last_sign_in_at: string | null;
}

export default function OrganizationsManagementPage() {
  const [orgs, setOrgs] = useState<OrganizationTreeItem[]>([]);
  const [tenantsRef, setTenantsRef] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "chamber" | "individual">("all");
  const [expandedOrgs, setExpandedOrgs] = useState<Record<string, boolean>>({});
  const [selectedWorkspace, setSelectedWorkspace] = useState<{
    orgName: string;
    ws: OrganizationTreeItem["workspaces"][0];
  } | null>(null);

  // Organization Create/Edit Modal
  const [orgModalOpen, setOrgModalOpen] = useState(false);
  const [editingOrg, setEditingOrg] = useState<OrganizationTreeItem | null>(null);
  const [orgForm, setOrgForm] = useState({
    name: "",
    slug: "",
    kind: "individual" as "individual" | "chamber",
    parentChamberOrgId: "",
    municipality: "",
    state: "MG",
    parliamentarianName: "",
    platformTenantId: "",
    description: "",
    agendaSyncUrl: "",
  });

  // Organization Delete Confirm
  const [deleteOrgTarget, setDeleteOrgTarget] = useState<OrganizationTreeItem | null>(null);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState("");

  // Workspace Modal
  const [wsModalOrg, setWsModalOrg] = useState<OrganizationTreeItem | null>(null);
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [wsName, setWsName] = useState("");
  const [wsKind, setWsKind] = useState<"cabinet" | "presidency" | "leadership" | "committee">("cabinet");
  const [wsStatus, setWsStatus] = useState<"active" | "inactive">("active");

  // Department Form
  const [deptName, setDeptName] = useState("");
  const [deptWorkspaceId, setDeptWorkspaceId] = useState("");

  // Client Members Manager Modal
  const [membersOrg, setMembersOrg] = useState<OrganizationTreeItem | null>(null);
  const [membersList, setMembersList] = useState<OrgMemberRow[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [newMember, setNewMember] = useState({
    displayName: "",
    email: "",
    role: "councilor",
    roleTitle: "Vereador / Parlamentar",
    phone: "",
    password: "",
    seatNumber: "",
    party: "",
    registrationNumber: "",
  });
  const [editingMember, setEditingMember] = useState<OrgMemberRow | null>(null);
  const [memberEditForm, setMemberEditForm] = useState({
    role: "advisor",
    status: "active" as "active" | "suspended" | "invited",
    displayName: "",
    roleTitle: "",
    phone: "",
    newPassword: "",
  });

  // Chamber Structure & Mesa Modal
  const [structureModalOrg, setStructureModalOrg] = useState<OrganizationTreeItem | null>(null);
  const [structureForm, setStructureForm] = useState({
    legislatureName: "Legislatura 2025–2028",
    startsOn: "2025-01-01",
    endsOn: "2028-12-31",
    totalSeats: "15",
    includeVice2: true,
    mesaTermYears: "2" as "1" | "2",
    allowMesaReelection: false,
  });

  // Portal Público Manager Modal
  const [portalOrg, setPortalOrg] = useState<OrganizationTreeItem | null>(null);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const [portalForm, setPortalForm] = useState({
    portal_slug: "",
    portal_enabled: true,
    cabinet_name: "",
    legislator_name: "",
    full_name: "",
    party: "",
    jurisdiction: "municipal" as "municipal" | "state" | "federal",
    institution_type: "city_council" as "city_council" | "state_assembly" | "house" | "senate",
    parliamentary_role: "vereador" as "vereador" | "deputado_estadual" | "deputado_federal" | "senador",
    municipality: "",
    state: "MG",
    district: "",
    legislature_number: "2025–2028",
    chamber_name: "",
    office_address: "",
    official_email: "",
    official_phone: "",
    official_site: "",
    bio_headline: "",
    biography: "",
  });

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listOrganizationsTopologyAction();
      if (!res.success) {
        setLoadError(res.error);
        setLoading(false);
        return;
      }
      const list = res.data as OrganizationTreeItem[];
      setOrgs(list);
      setTenantsRef((res.tenants ?? []) as { id: string; name: string }[]);
      const firstOrgId = list[0]?.id;
      if (firstOrgId) {
        setExpandedOrgs((prev) => (Object.keys(prev).length === 0 ? { [firstOrgId]: true } : prev));
      }
    } catch {
      setLoadError("Erro ao carregar topologia de organizações.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);

  const toggleExpand = (id: string) => {
    setExpandedOrgs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openMembersManager = async (org: OrganizationTreeItem) => {
    setMembersOrg(org);
    setModalError(null);
    setEditingMember(null);
    setLoadingMembers(true);
    try {
      const res = await listOrganizationMembersAction(org.id);
      if (!res.success) {
        setModalError(res.error);
        setMembersList([]);
        return;
      }
      setMembersList(res.data as OrgMemberRow[]);
    } finally {
      setLoadingMembers(false);
    }
  };

  const clientBaseUrl = (process.env.NEXT_PUBLIC_CLIENT_APP_URL || "http://localhost:3000").replace(/\/$/, "");

  const openPortalManager = async (org: OrganizationTreeItem) => {
    setPortalOrg(org);
    setModalError(null);
    setLoadingPortal(true);
    try {
      const res = await getOrganizationPortalProfileAction(org.id);
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      const p: any = res.profile;
      const o: any = res.organization;
      setPortalForm({
        portal_slug: p?.portal_slug || o.slug || "",
        portal_enabled: p ? Boolean(p.portal_enabled) : true,
        cabinet_name: p?.cabinet_name || o.name || "",
        legislator_name: p?.legislator_name || o.parliamentarian_name || o.name || "",
        full_name: p?.full_name || p?.legislator_name || o.parliamentarian_name || "",
        party: p?.party || "",
        jurisdiction: p?.jurisdiction || "municipal",
        institution_type: p?.institution_type || "city_council",
        parliamentary_role: p?.parliamentary_role || "vereador",
        municipality: p?.municipality || o.municipality || "",
        state: p?.state || o.state || "MG",
        district: p?.district || "",
        legislature_number: p?.legislature_number || "2025–2028",
        chamber_name: p?.chamber_name || (o.kind === "chamber" ? o.name : `Câmara Municipal de ${o.municipality || ""}`),
        office_address: p?.office_address || "",
        official_email: p?.official_email || "",
        official_phone: p?.official_phone || "",
        official_site: p?.official_site || "",
        bio_headline: p?.bio_headline || "",
        biography: p?.biography || "",
      });
    } finally {
      setLoadingPortal(false);
    }
  };

  const handleSavePortalProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portalOrg) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await upsertOrganizationPortalProfileAction(portalOrg.id, portalForm);
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setPortalOrg(null);
      setActionSuccess(`Portal Público de "${portalForm.cabinet_name}" atualizado e validado.`);
      await loadOrganizations();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      const res = await upsertConnectionConfig({
        organizationId: editingOrg?.id,
        platformTenantId: orgForm.platformTenantId || null,
        parentChamberOrgId: orgForm.kind === "individual" ? orgForm.parentChamberOrgId || null : null,
        name: orgForm.name,
        slug: orgForm.slug,
        kind: orgForm.kind,
        municipality: orgForm.municipality,
        state: orgForm.state,
        parliamentarianName: orgForm.parliamentarianName,
        description: orgForm.description,
        agendaSyncUrl: orgForm.agendaSyncUrl,
      });
      if (!res.success) {
        setModalError(res.error || "Erro ao salvar organização.");
        return;
      }
      setOrgModalOpen(false);
      setEditingOrg(null);
      setActionSuccess(editingOrg ? "Organização atualizada com sucesso." : "Nova organização criada.");
      await loadOrganizations();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleOrgStatus = async (org: OrganizationTreeItem) => {
    setActionError(null);
    const mode = org.status === "active" ? "suspend" : "activate";
    const res = await archiveOrDeleteOrganizationAction(org.id, mode);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setActionSuccess(`Organização "${org.name}" ${mode === "activate" ? "reativada" : "suspensa"}.`);
    await loadOrganizations();
  };

  const handleDeleteOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteOrgTarget) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await archiveOrDeleteOrganizationAction(deleteOrgTarget.id, "delete", deleteConfirmSlug);
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setDeleteOrgTarget(null);
      setDeleteConfirmSlug("");
      setActionSuccess(`Organização "${deleteOrgTarget.name}" removida.`);
      await loadOrganizations();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsModalOrg) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await upsertWorkspaceAction({
        id: editingWsId || undefined,
        organizationId: wsModalOrg.id,
        name: wsName,
        kind: wsKind,
        status: wsStatus,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setWsModalOrg(null);
      setEditingWsId(null);
      setWsName("");
      setActionSuccess("Workspace atualizado com sucesso.");
      await loadOrganizations();
    } finally {
      setSaving(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!membersOrg) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await addOrInviteClientMemberAction({
        organizationId: membersOrg.id,
        displayName: newMember.displayName,
        email: newMember.email,
        role: newMember.role,
        roleTitle: newMember.roleTitle,
        phone: newMember.phone,
        password: newMember.password,
        seatNumber: newMember.seatNumber.trim() ? Number(newMember.seatNumber.trim()) : null,
        party: newMember.party,
        registrationNumber: newMember.registrationNumber,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setNewMember({
        displayName: "",
        email: "",
        role: "advisor",
        roleTitle: "Assessor Parlamentar",
        phone: "",
        password: "",
        seatNumber: "",
        party: "",
        registrationNumber: "",
      });
      setActionSuccess("Integrante adicionado/atualizado no gabinete.");
      await openMembersManager(membersOrg);
      await loadOrganizations();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMemberEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!membersOrg || !editingMember) return;
    setModalError(null);
    setSaving(true);
    try {
      const res = await updateClientMemberAction(membersOrg.id, editingMember.id, memberEditForm);
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setEditingMember(null);
      await openMembersManager(membersOrg);
    } finally {
      setSaving(false);
    }
  };

  const filteredOrgs = orgs.filter((org) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q ||
      org.name.toLowerCase().includes(q) ||
      org.city.toLowerCase().includes(q) ||
      org.slug.toLowerCase().includes(q);
    const matchesKind = kindFilter === "all" || org.kind === kindFilter;
    return matchesSearch && matchesKind;
  });

  const totalWorkspaces = orgs.reduce((sum, o) => sum + o.workspaces.length, 0);
  const totalMembers = orgs.reduce((sum, o) => sum + (o.membersTotal || 0), 0);
  const chamberOrgs = orgs.filter((o) => o.kind === "chamber");

  return (
    <MasterShell
      title="Organizações, Gabinetes & Membros"
      subtitle="Administração completa da topologia operational-plane (organizations, workspaces, departments e memberships)"
      badgeText="Operational Topology"
      actions={
        <Button
          variant="primary"
          size="sm"
          className="text-xs whitespace-nowrap"
          onClick={() => {
            setEditingOrg(null);
            setModalError(null);
            setOrgForm({
              name: "",
              slug: "",
              kind: "individual",
              parentChamberOrgId: chamberOrgs[0]?.id || "",
              municipality: chamberOrgs[0]?.city && chamberOrgs[0].city !== "—" ? chamberOrgs[0].city : "",
              state: chamberOrgs[0]?.state || "MG",
              parliamentarianName: "",
              platformTenantId: tenantsRef[0]?.id || "",
              description: "",
              agendaSyncUrl: "",
            });
            setOrgModalOpen(true);
          }}
        >
          <Plus className="h-3.5 w-3.5 mr-1" /> Nova Organização
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Controle Hierárquico Multi-Tenant:</strong> Gerencie organizações, gabinetes (workspaces), departamentos, convites, papéis RBAC e credenciais de acesso de todos os clientes.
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

      {/* Summary Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Organizações Registradas</div>
            <div className="text-2xl font-bold font-heading text-ink">{orgs.length}</div>
            <div className="text-[11px] text-muted">
              {orgs.filter((o) => o.kind === "chamber").length}{" "}
              {orgs.filter((o) => o.kind === "chamber").length === 1 ? "câmara" : "câmaras"} ·{" "}
              {orgs.filter((o) => o.kind === "individual").length}{" "}
              {orgs.filter((o) => o.kind === "individual").length === 1 ? "gabinete" : "gabinetes"}
            </div>
          </div>
          <Building2 className="h-8 w-8 text-green/60" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Workspaces Ativos</div>
            <div className="text-2xl font-bold font-heading text-ink">{totalWorkspaces}</div>
            <div className="text-[11px] text-green font-semibold">100% isolamento RLS</div>
          </div>
          <FolderTree className="h-8 w-8 text-green/60" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Integrantes Ativos (Clientes)</div>
            <div className="text-2xl font-bold font-heading text-ink">{totalMembers} usuário(s)</div>
            <div className="text-[11px] text-muted">Gerenciáveis pelo Control Plane</div>
          </div>
          <Server className="h-8 w-8 text-green/60" />
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
              <input
                type="text"
                placeholder="Buscar organização, cidade ou slug..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-10 w-full pl-9 pr-4 rounded-md border border-line bg-surface text-xs text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-green"
              />
            </div>
            <div className="flex items-center gap-2 w-full md:w-auto">
              <Select
                aria-label="Filtrar por topologia"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as "all" | "chamber" | "individual")}
                className="w-full sm:w-auto sm:min-w-[230px]"
                options={[
                  { value: "all", label: "Todas as Topologias" },
                  { value: "chamber", label: "Câmaras Municipais (Multi-Gabinetes)" },
                  { value: "individual", label: "Gabinetes Individuais" },
                ]}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="space-y-3">
          <SkeletonLoader variant="card" />
          <SkeletonLoader variant="card" />
        </div>
      ) : loadError ? (
        <ErrorState
          title="Erro ao carregar organizações"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadOrganizations}
        />
      ) : filteredOrgs.length === 0 ? (
        <EmptyState
          title="Nenhuma organização localizada"
          description="Cadastre uma nova organização clicando em 'Nova Organização' ou ajuste os filtros."
        />
      ) : (
        <div className="space-y-4">
          {filteredOrgs.map((org) => {
            const isExpanded = expandedOrgs[org.id] ?? false;

            return (
              <Card key={org.id} className="overflow-hidden border border-line">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 bg-paper/30 border-b border-line">
                  <div
                    onClick={() => toggleExpand(org.id)}
                    className="flex items-center gap-3 cursor-pointer flex-1"
                  >
                    <button
                      type="button"
                      className="p-1 rounded-sm text-muted hover:text-ink hover:bg-card transition-colors"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-green" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-muted" />
                      )}
                    </button>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-heading font-bold text-sm text-ink">{org.name}</h3>
                        <Badge variant={org.kind === "chamber" ? "blue" : "neutral"}>
                          {org.kind === "chamber" ? "Câmara Municipal" : "Gabinete Individual"}
                        </Badge>
                        {org.status === "active" ? (
                          <Badge variant="green" dot>Ativo</Badge>
                        ) : (
                          <Badge variant="amber" dot>{org.status}</Badge>
                        )}
                      </div>
                      <div className="text-[11px] text-muted flex flex-wrap items-center gap-2.5 mt-0.5">
                        <span>Slug: <code className="font-mono text-ink">{org.slug}</code></span>
                        <span>•</span>
                        <span>Localidade: {org.city}/{org.state}</span>
                        <span>•</span>
                        <span>Membros: <strong className="text-ink">{org.membersTotal || 0}</strong></span>
                        {org.parentChamberName && (
                          <>
                            <span>•</span>
                            <span className="text-green font-semibold">
                              ↳ Câmara: {org.parentChamberName}
                            </span>
                          </>
                        )}
                        {org.kind === "chamber" && org.legislatureName && (
                          <>
                            <span>•</span>
                            <span className="text-blue font-semibold">
                              {org.legislatureName} ({org.linkedCouncilorsCount || 0}/{org.totalSeats || 15} vereadores)
                            </span>
                          </>
                        )}
                        {org.kind === "chamber" && (org.activePresidentName || org.scheduledNextPresidentLabel) && (
                          <>
                            <span>•</span>
                            <span className="text-ink font-semibold">
                              {org.activePresidentName
                                ? `Presidente Atual: ${org.activePresidentName}`
                                : `Próx. Presidência: ${org.scheduledNextPresidentLabel}`}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 self-end lg:self-center">
                    {org.kind === "chamber" && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs whitespace-nowrap"
                        onClick={() => {
                          setModalError(null);
                          setStructureModalOrg(org);
                          setStructureForm({
                            legislatureName: org.legislatureName || "Legislatura 2025–2028",
                            startsOn: org.legislatureStartsOn || "2025-01-01",
                            endsOn: org.legislatureEndsOn || "2028-12-31",
                            totalSeats: String(org.totalSeats ?? 15),
                            includeVice2: org.includeVice2 ?? true,
                            mesaTermYears: String(org.mesaTermYears ?? 2) as "1" | "2",
                            allowMesaReelection: Boolean(org.allowMesaReelection),
                          });
                        }}
                      >
                        <Building2 className="h-3.5 w-3.5 mr-1 text-gold" /> Estrutura & Mesa
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs whitespace-nowrap"
                      onClick={() => openPortalManager(org)}
                    >
                      <Globe className="h-3.5 w-3.5 mr-1 text-blue" /> Portal Público
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs whitespace-nowrap"
                      onClick={() => openMembersManager(org)}
                    >
                      <Users className="h-3.5 w-3.5 mr-1 text-green" /> Membros
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs whitespace-nowrap"
                      onClick={() => {
                        setModalError(null);
                        setEditingWsId(null);
                        setWsName("");
                        setWsKind("cabinet");
                        setWsStatus("active");
                        setWsModalOrg(org);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" /> Workspace
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0"
                      title="Editar Organização"
                      onClick={() => {
                        setEditingOrg(org);
                        setModalError(null);
                        setOrgForm({
                          name: org.name,
                          slug: org.slug,
                          kind: org.kind,
                          parentChamberOrgId: org.parentChamberOrgId || "",
                          municipality: org.city === "—" ? "" : org.city,
                          state: org.state,
                          parliamentarianName: org.parliamentarianName || "",
                          platformTenantId: org.platformTenantId || "",
                          description: org.description || "",
                          agendaSyncUrl: org.agendaSyncUrl || "",
                        });
                        setOrgModalOpen(true);
                      }}
                    >
                      <Edit2 className="h-3.5 w-3.5 text-muted hover:text-ink" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={`h-8 w-8 p-0 ${org.status === "active" ? "text-amber-700" : "text-green"}`}
                      title={org.status === "active" ? "Suspender Organização" : "Reativar Organização"}
                      onClick={() => handleToggleOrgStatus(org)}
                    >
                      <Power className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0 text-red hover:bg-red/10"
                      title="Excluir Organização"
                      onClick={() => {
                        setModalError(null);
                        setDeleteConfirmSlug("");
                        setDeleteOrgTarget(org);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="bg-card divide-y divide-line">
                    <div className="p-3 md:p-0">
                      <ResponsiveTable
                        data={org.workspaces}
                        keyExtractor={(ws) => ws.id}
                        emptyMessage="Nenhum workspace cadastrado nesta organização."
                        columns={[
                          {
                            key: "name",
                            header: "Workspace / Gabinete",
                            headerClassName: "pl-12",
                            className: "pl-12 font-medium text-xs text-ink",
                            mobileRole: "title",
                            cell: (ws) => (
                              <div className="flex items-center gap-2">
                                <span className="text-muted hidden md:inline">•</span>
                                <span>{ws.name}</span>
                              </div>
                            ),
                          },
                          {
                            key: "kind",
                            header: "Tipo",
                            mobileLabel: "Tipo",
                            mobileRole: "subtitle",
                            cell: (ws) => (
                              <span className="text-[11px] font-semibold text-muted uppercase">
                                {ws.kind === "presidency"
                                  ? "Presidência"
                                  : ws.kind === "committee"
                                    ? "Comissão"
                                    : ws.kind === "leadership"
                                      ? "Liderança"
                                      : "Gabinete"}
                              </span>
                            ),
                          },
                          {
                            key: "parliamentarian",
                            header: "Titular / Responsável",
                            mobileLabel: "Responsável",
                            className: "text-xs text-muted",
                            cell: (ws) => ws.parliamentarian || "—",
                          },
                          {
                            key: "membersCount",
                            header: "Membros",
                            headerClassName: "text-center",
                            className: "md:text-center text-xs font-semibold",
                            mobileLabel: "Membros",
                            cell: (ws) => ws.membersCount,
                          },
                          {
                            key: "status",
                            header: "Status",
                            mobileRole: "badge",
                            cell: (ws) =>
                              ws.status === "active" ? (
                                <Badge variant="green" dot>Ativo</Badge>
                              ) : (
                                <Badge variant="amber" dot>Suspenso</Badge>
                              ),
                          },
                          {
                            key: "actions",
                            header: "Ações",
                            headerClassName: "text-right pr-4",
                            className: "text-right pr-4",
                            mobileRole: "actions",
                            cell: (ws) => (
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setSelectedWorkspace({ orgName: org.name, ws })}
                                  className="text-xs text-green hover:underline min-h-[44px] lg:min-h-[28px] lg:h-7 px-2"
                                >
                                  Inspecionar
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0"
                                  title="Editar Workspace"
                                  aria-label={`Editar workspace ${ws.name}`}
                                  onClick={() => {
                                    setModalError(null);
                                    setEditingWsId(ws.id);
                                    setWsName(ws.name);
                                    setWsKind(ws.kind);
                                    setWsStatus(ws.status === "active" ? "active" : "inactive");
                                    setWsModalOrg(org);
                                  }}
                                >
                                  <Edit2 className="h-3.5 w-3.5 text-muted" />
                                </Button>
                                {org.workspaces.length > 1 && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 lg:w-7 p-0 text-red hover:bg-red/10"
                                    title="Remover Workspace"
                                    aria-label={`Remover workspace ${ws.name}`}
                                    onClick={async () => {
                                      if (!confirm(`Remover workspace "${ws.name}"?`)) return;
                                      const r = await deleteWorkspaceAction(org.id, ws.id);
                                      if (!r.success) setActionError(r.error);
                                      else await loadOrganizations();
                                    }}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            ),
                          },
                        ]}
                      />
                    </div>

                    {/* Departments sub-strip */}
                    <div className="p-4 bg-paper/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-ink">Departamentos:</span>
                        {(org.departments ?? []).length === 0 ? (
                          <span className="text-muted">Nenhum setor cadastrado</span>
                        ) : (
                          (org.departments ?? []).map((dept) => (
                            <span
                              key={dept.id}
                              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-2.5 py-0.5 text-[11px] text-ink"
                            >
                              {dept.name}
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await deleteDepartmentAction(org.id, dept.id);
                                  if (!r.success) setActionError(r.error);
                                  else await loadOrganizations();
                                }}
                                className="text-red hover:opacity-75 font-bold cursor-pointer"
                                title="Remover departamento"
                              >
                                ×
                              </button>
                            </span>
                          ))
                        )}
                      </div>
                      {org.workspaces[0]?.id && (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const primaryWsId = org.workspaces[0]?.id;
                            if (!deptName.trim() || !primaryWsId) return;
                            const targetWs = deptWorkspaceId || primaryWsId;
                            const r = await upsertDepartmentAction({
                              organizationId: org.id,
                              workspaceId: targetWs,
                              name: deptName,
                              kind: "administrative",
                              status: "active",
                            });
                            if (!r.success) setActionError(r.error);
                            else {
                              setDeptName("");
                              await loadOrganizations();
                            }
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            placeholder="Novo departamento..."
                            value={deptName}
                            onChange={(e) => {
                              setDeptName(e.target.value);
                              if (org.workspaces[0]?.id) {
                                setDeptWorkspaceId(org.workspaces[0].id);
                              }
                            }}
                            className="h-8 rounded border border-line bg-surface px-2.5 text-xs text-ink"
                          />
                          <Button type="submit" variant="outline" size="sm" className="h-8 text-xs whitespace-nowrap">
                            + Setor
                          </Button>
                        </form>
                      )}
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal: Create/Edit Organization */}
      <Modal
        isOpen={orgModalOpen}
        onClose={() => setOrgModalOpen(false)}
        title={editingOrg ? `Editar Organização: ${editingOrg.name}` : "Nova Organização Operacional"}
        description="Cadastro ou edição direta no Operational Plane vinculada ao Control Plane"
        size="lg"
      >
        <form onSubmit={handleSaveOrganization} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              label="Nome da Organização *"
              value={orgForm.name}
              onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
              required
            />
            <Input
              label="Slug Único *"
              value={orgForm.slug}
              onChange={(e) => setOrgForm({ ...orgForm, slug: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Select
              label="Tipo"
              value={orgForm.kind}
              onChange={(e) => setOrgForm({ ...orgForm, kind: e.target.value as "individual" | "chamber" })}
              options={[
                { value: "individual", label: "Gabinete Individual" },
                { value: "chamber", label: "Câmara Municipal" },
              ]}
            />
            <Input
              label="Município *"
              value={orgForm.municipality}
              onChange={(e) => setOrgForm({ ...orgForm, municipality: e.target.value })}
              required
            />
            <Input
              label="UF *"
              value={orgForm.state}
              onChange={(e) => setOrgForm({ ...orgForm, state: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              label="Titular / Parlamentar"
              value={orgForm.parliamentarianName}
              onChange={(e) => setOrgForm({ ...orgForm, parliamentarianName: e.target.value })}
            />
            <Select
              label="Inquilino Pai (Control Plane)"
              value={orgForm.platformTenantId}
              onChange={(e) => setOrgForm({ ...orgForm, platformTenantId: e.target.value })}
            >
              <option value="">Sem vínculo direto</option>
              {tenantsRef.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
          </div>
            <Input
              label="Descrição Institucional"
              value={orgForm.description}
              onChange={(e) => setOrgForm({ ...orgForm, description: e.target.value })}
            />
          {orgForm.kind === "individual" && (
            <Select
              label="Câmara Municipal Controladora *"
              value={orgForm.parentChamberOrgId}
              onChange={(e) => setOrgForm({ ...orgForm, parentChamberOrgId: e.target.value })}
              required={!editingOrg}
            >
              <option value="">Selecione a Câmara Municipal...</option>
              {chamberOrgs.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name} ({ch.city}/{ch.state})
                </option>
              ))}
            </Select>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setOrgModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Organização"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Workspace Create/Edit */}
      <Modal
        isOpen={!!wsModalOrg}
        onClose={() => setWsModalOrg(null)}
        title={editingWsId ? "Editar Workspace" : `Novo Workspace — ${wsModalOrg?.name}`}
        size="md"
      >
        <form onSubmit={handleSaveWorkspace} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <Input
            label="Nome do Workspace / Gabinete *"
            value={wsName}
            onChange={(e) => setWsName(e.target.value)}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Tipo"
              value={wsKind}
              onChange={(e) => setWsKind(e.target.value as any)}
              options={[
                { value: "cabinet", label: "Gabinete" },
                { value: "presidency", label: "Presidência" },
                { value: "leadership", label: "Liderança" },
                { value: "committee", label: "Comissão" },
              ]}
            />
            <Select
              label="Status"
              value={wsStatus}
              onChange={(e) => setWsStatus(e.target.value as any)}
              options={[
                { value: "active", label: "Ativo" },
                { value: "inactive", label: "Inativo" },
              ]}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setWsModalOrg(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Workspace"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Client Members Management */}
      <Modal
        isOpen={!!membersOrg}
        onClose={() => setMembersOrg(null)}
        title={`Membros do Gabinete — ${membersOrg?.name}`}
        description="Adicione titulares ou assessores, altere papéis RBAC, suspenda ou redefina credenciais."
        size="lg"
      >
        <div className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}

          {loadingMembers ? (
            <SkeletonLoader variant="table-row" count={3} />
          ) : (
            <div className="max-h-64 overflow-y-auto border border-line rounded-lg divide-y divide-line">
              {membersList.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted">Nenhum membro cadastrado neste gabinete.</div>
              ) : (
                membersList.map((m) => (
                  <div key={m.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-ink flex items-center gap-2">
                        <span>{m.display_name}</span>
                        <Badge variant={m.status === "active" ? "green" : "amber"}>{m.role}</Badge>
                      </div>
                      <div className="text-[11px] text-muted font-mono">
                        {m.email} · {m.institutional_role}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        onClick={() => {
                          setEditingMember(m);
                          setMemberEditForm({
                            role: m.role,
                            status: (m.status === "suspended" ? "suspended" : m.status === "invited" ? "invited" : "active"),
                            displayName: m.display_name,
                            roleTitle: m.institutional_role,
                            phone: m.phone || "",
                            newPassword: "",
                          });
                        }}
                      >
                        Editar
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 text-[11px]"
                        title="Enviar e-mail de redefinição de senha"
                        onClick={async () => {
                          if (!m.email || m.email === "—") return;
                          const r = await sendClientPasswordResetAction(m.email, m.organization_id);
                          if (!r.success) setModalError(r.error);
                          else setActionSuccess(r.message);
                        }}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-red hover:bg-red/10"
                        onClick={async () => {
                          if (!confirm(`Remover "${m.display_name}" desta organização?`)) return;
                          const r = await removeClientMemberAction(m.organization_id, m.id);
                          if (!r.success) setModalError(r.error);
                          else if (membersOrg) await openMembersManager(membersOrg);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {editingMember ? (
            <form onSubmit={handleSaveMemberEdit} className="border-t border-line pt-3 space-y-3 bg-paper/30 p-3 rounded-lg">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-ink">Editar Membro: {editingMember.email}</h4>
                <button type="button" onClick={() => setEditingMember(null)} className="text-xs underline text-muted cursor-pointer">
                  Voltar
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Nome de Exibição"
                  value={memberEditForm.displayName}
                  onChange={(e) => setMemberEditForm({ ...memberEditForm, displayName: e.target.value })}
                />
                <Input
                  label="Cargo Institucional"
                  value={memberEditForm.roleTitle}
                  onChange={(e) => setMemberEditForm({ ...memberEditForm, roleTitle: e.target.value })}
                />
                <Select
                  label="Papel RBAC"
                  value={memberEditForm.role}
                  onChange={(e) => setMemberEditForm({ ...memberEditForm, role: e.target.value })}
                  options={[
                    { value: "councilor", label: "Vereador (Câmara Municipal)" },
                    { value: "parliamentarian", label: "Parlamentar / Titular" },
                    { value: "president", label: "Presidente da Câmara" },
                    { value: "mesa_secretary", label: "Secretário da Mesa" },
                    { value: "session_operator", label: "Operador de Plenário" },
                    { value: "legislative_clerk", label: "Secretário Legislativo" },
                    { value: "legal_counsel", label: "Procurador / Assessor Jurídico" },
                    { value: "councilor_advisor", label: "Assessor de Bancada" },
                    { value: "owner", label: "Proprietário (Owner)" },
                    { value: "chief_of_staff", label: "Chefe de Gabinete" },
                    { value: "admin", label: "Administrador Local" },
                    { value: "advisor", label: "Assessor" },
                    { value: "staff", label: "Equipe Operacional" },
                    { value: "intern", label: "Estagiário" },
                  ]}
                />
                <Select
                  label="Status"
                  value={memberEditForm.status}
                  onChange={(e) => setMemberEditForm({ ...memberEditForm, status: e.target.value as any })}
                  options={[
                    { value: "active", label: "Ativo" },
                    { value: "suspended", label: "Suspenso" },
                    { value: "invited", label: "Convidado" },
                  ]}
                />
              </div>
              <Input
                label="Definir Nova Senha Direta (opcional, mín. 8 caracteres)"
                type="password"
                placeholder="Deixe vazio para não alterar"
                value={memberEditForm.newPassword}
                onChange={(e) => setMemberEditForm({ ...memberEditForm, newPassword: e.target.value })}
              />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditingMember(null)}>
                  Cancelar
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={saving}>
                  Salvar Alterações
                </Button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleAddMember} className="border-t border-line pt-3 space-y-3">
              <h4 className="text-xs font-bold text-ink">Adicionar ou Convidar Usuário no Gabinete</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Nome Completo *"
                  value={newMember.displayName}
                  onChange={(e) => setNewMember({ ...newMember, displayName: e.target.value })}
                  required
                />
                <Input
                  label="E-mail *"
                  type="email"
                  value={newMember.email}
                  onChange={(e) => setNewMember({ ...newMember, email: e.target.value })}
                  required
                />
                <Select
                  label="Papel RBAC *"
                  value={newMember.role}
                  onChange={(e) => setNewMember({ ...newMember, role: e.target.value })}
                  options={[
                    { value: "councilor", label: "Vereador (Câmara Municipal)" },
                    { value: "parliamentarian", label: "Parlamentar / Titular" },
                    { value: "president", label: "Presidente da Câmara" },
                    { value: "mesa_secretary", label: "Secretário da Mesa" },
                    { value: "session_operator", label: "Operador de Plenário" },
                    { value: "legislative_clerk", label: "Secretário Legislativo" },
                    { value: "legal_counsel", label: "Procurador Jurídico" },
                    { value: "councilor_advisor", label: "Assessor de Bancada" },
                    { value: "chief_of_staff", label: "Chefe de Gabinete" },
                    { value: "advisor", label: "Assessor" },
                    { value: "staff", label: "Equipe" },
                    { value: "intern", label: "Estagiário" },
                  ]}
                />
              </div>
              {(newMember.role === "councilor" || newMember.role === "parliamentarian") && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-mint/20 p-2.5 rounded-lg border border-green/20">
                  <Input
                    label="Nº da Cadeira na Câmara"
                    type="number"
                    min={1}
                    max={50}
                    placeholder="Ex.: 3"
                    value={newMember.seatNumber}
                    onChange={(e) => setNewMember({ ...newMember, seatNumber: e.target.value })}
                  />
                  <Input
                    label="Partido"
                    placeholder="Ex.: PSD"
                    value={newMember.party}
                    onChange={(e) => setNewMember({ ...newMember, party: e.target.value })}
                  />
                  <Input
                    label="Matrícula"
                    placeholder="Ex.: VER-2025-003"
                    value={newMember.registrationNumber}
                    onChange={(e) => setNewMember({ ...newMember, registrationNumber: e.target.value })}
                  />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Cargo / Função"
                  value={newMember.roleTitle}
                  onChange={(e) => setNewMember({ ...newMember, roleTitle: e.target.value })}
                />
                <Input
                  label="Senha Inicial (opcional — se vazio, envia convite por e-mail)"
                  type="password"
                  placeholder="Mín. 8 caracteres"
                  value={newMember.password}
                  onChange={(e) => setNewMember({ ...newMember, password: e.target.value })}
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="sm" disabled={saving}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Adicionar Membro
                </Button>
              </div>
            </form>
          )}
        </div>
      </Modal>

      {/* Modal: Workspace Inspection */}
      <Modal
        isOpen={!!selectedWorkspace}
        onClose={() => setSelectedWorkspace(null)}
        title={`Inspeção de Workspace: ${selectedWorkspace?.ws.name}`}
        description={`Organização Vinculada: ${selectedWorkspace?.orgName}`}
        size="md"
      >
        {selectedWorkspace && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded border border-line p-3 bg-paper/40">
                <span className="text-muted block">ID do Workspace:</span>
                <span className="font-mono font-bold text-ink break-all">{selectedWorkspace.ws.id}</span>
              </div>
              <div className="rounded border border-line p-3 bg-paper/40">
                <span className="text-muted block">Tipo Institucional:</span>
                <span className="font-bold text-ink">
                  {selectedWorkspace.ws.kind === "presidency"
                    ? "Presidência"
                    : selectedWorkspace.ws.kind === "committee"
                      ? "Comissão"
                      : selectedWorkspace.ws.kind === "leadership"
                        ? "Liderança"
                        : "Gabinete"}
                </span>
              </div>
              <div className="rounded border border-line p-3 bg-paper/40">
                <span className="text-muted block">Titular:</span>
                <span className="font-semibold text-ink">{selectedWorkspace.ws.parliamentarian}</span>
              </div>
              <div className="rounded border border-line p-3 bg-paper/40">
                <span className="text-muted block">Status do Workspace:</span>
                <Badge variant={selectedWorkspace.ws.status === "active" ? "green" : "amber"} dot>
                  {selectedWorkspace.ws.status === "active" ? "Operacional" : "Suspenso"}
                </Badge>
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <Button variant="primary" size="sm" onClick={() => setSelectedWorkspace(null)}>
                Fechar Inspeção
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal: Portal Público Editor & Validation */}
      <Modal
        isOpen={!!portalOrg}
        onClose={() => setPortalOrg(null)}
        title={`Portal Público — ${portalOrg?.name}`}
        description="Configure e valide as informações públicas exibidas aos cidadãos no Portal da Transparência."
        size="lg"
      >
        {loadingPortal ? (
          <SkeletonLoader variant="text" count={5} />
        ) : (
          <form onSubmit={handleSavePortalProfile} className="space-y-4 text-xs">
            {modalError && (
              <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
            )}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-paper/40 p-3">
              <label className="flex items-center gap-2 font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={portalForm.portal_enabled}
                  onChange={(e) => setPortalForm({ ...portalForm, portal_enabled: e.target.checked })}
                  className="h-4 w-4 accent-[#176B52]"
                />
                <span>
                  Portal Público publicado e acessível em{" "}
                  <code className="font-mono text-green">/portal/{portalForm.portal_slug || "..."}</code>
                </span>
              </label>
              {portalForm.portal_slug && (
                <a
                  href={`${clientBaseUrl}/portal/${portalForm.portal_slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-green hover:underline shrink-0"
                >
                  Abrir Portal <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Input
                label="Slug do Portal Público *"
                value={portalForm.portal_slug}
                onChange={(e) => setPortalForm({ ...portalForm, portal_slug: e.target.value })}
                required
              />
              <Input
                label="Nome do Gabinete / Instituição *"
                value={portalForm.cabinet_name}
                onChange={(e) => setPortalForm({ ...portalForm, cabinet_name: e.target.value })}
                required
              />
              <Input
                label="Nome Público / Urna *"
                value={portalForm.legislator_name}
                onChange={(e) => setPortalForm({ ...portalForm, legislator_name: e.target.value })}
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <Input
                label="Partido"
                value={portalForm.party}
                onChange={(e) => setPortalForm({ ...portalForm, party: e.target.value })}
              />
              <Select
                label={portalOrg?.kind === "chamber" ? "Natureza do Portal" : "Cargo / Natureza"}
                value={portalForm.parliamentary_role}
                onChange={(e) =>
                  setPortalForm({
                    ...portalForm,
                    parliamentary_role: e.target.value as any,
                  })
                }
                options={[
                  {
                    value: "vereador",
                    label:
                      portalOrg?.kind === "chamber"
                        ? "Câmara Municipal / Vereança"
                        : "Vereador(a)",
                  },
                  { value: "deputado_estadual", label: "Deputado(a) Estadual" },
                  { value: "deputado_federal", label: "Deputado(a) Federal" },
                  { value: "senador", label: "Senador(a)" },
                ]}
              />
              <Input
                label="Município *"
                value={portalForm.municipality}
                onChange={(e) => setPortalForm({ ...portalForm, municipality: e.target.value })}
                required
              />
              <Input
                label="UF *"
                value={portalForm.state}
                onChange={(e) => setPortalForm({ ...portalForm, state: e.target.value })}
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Input
                label="Casa Legislativa *"
                value={portalForm.chamber_name}
                onChange={(e) => setPortalForm({ ...portalForm, chamber_name: e.target.value })}
                required
              />
              <Input
                label="E-mail Oficial"
                type="email"
                value={portalForm.official_email}
                onChange={(e) => setPortalForm({ ...portalForm, official_email: e.target.value })}
              />
              <Input
                label="Telefone Oficial"
                value={portalForm.official_phone}
                onChange={(e) => setPortalForm({ ...portalForm, official_phone: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Input
                label="Site Oficial"
                value={portalForm.official_site}
                onChange={(e) => setPortalForm({ ...portalForm, official_site: e.target.value })}
                placeholder="https://..."
              />
              <Input
                label="Endereço do Gabinete"
                value={portalForm.office_address}
                onChange={(e) => setPortalForm({ ...portalForm, office_address: e.target.value })}
              />
            </div>

            <Input
              label="Frase de Destaque (Headline)"
              value={portalForm.bio_headline}
              onChange={(e) => setPortalForm({ ...portalForm, bio_headline: e.target.value })}
            />

            <div>
              <label className="block font-semibold text-ink mb-1">Biografia Oficial</label>
              <textarea
                rows={3}
                value={portalForm.biography}
                onChange={(e) => setPortalForm({ ...portalForm, biography: e.target.value })}
                className="w-full rounded-md border border-line bg-surface px-3 py-2 text-xs text-ink"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <Button type="button" variant="outline" size="sm" onClick={() => setPortalOrg(null)}>
                Cancelar
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? "Salvando..." : "Salvar e Validar Portal Público"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal: Chamber Structure & Mesa Config */}
      <Modal
        isOpen={!!structureModalOrg}
        onClose={() => setStructureModalOrg(null)}
        title={`Estrutura & Mesa Diretora — ${structureModalOrg?.name}`}
        description="Ajuste quantidade de cadeiras, legislatura e composição de cargos da Mesa Diretora"
        size="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!structureModalOrg) return;
            setModalError(null);
            setSaving(true);
            try {
              const res = await updateChamberStructureAction(structureModalOrg.id, {
                legislatureId: structureModalOrg.legislatureId,
                totalSeats: Number(structureForm.totalSeats) || 15,
                legislatureName: structureForm.legislatureName,
                startsOn: structureForm.startsOn,
                endsOn: structureForm.endsOn,
                includeVice2: structureForm.includeVice2,
                mesaTermYears: structureForm.mesaTermYears === "1" ? 1 : 2,
                allowMesaReelection: structureForm.allowMesaReelection,
              });
              if (!res.success) {
                setModalError(res.error);
                return;
              }
              setStructureModalOrg(null);
              await loadOrganizations();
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
            <Input
              label="Total de Cadeiras (Vereadores) *"
              type="number"
              min={5}
              max={100}
              value={structureForm.totalSeats}
              onChange={(e) => setStructureForm({ ...structureForm, totalSeats: e.target.value })}
              required
            />
            <Select
              label="Duração da Mesa Diretora"
              value={structureForm.mesaTermYears}
              onChange={(e) =>
                setStructureForm({ ...structureForm, mesaTermYears: e.target.value as "1" | "2" })
              }
            >
              <option value="2">Bienal (2 anos)</option>
              <option value="1">Anual (1 ano)</option>
            </Select>
          </div>
          <Input
            label="Legislatura Ativa"
            value={structureForm.legislatureName}
            onChange={(e) => setStructureForm({ ...structureForm, legislatureName: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Início da Legislatura"
              type="date"
              value={structureForm.startsOn}
              onChange={(e) => setStructureForm({ ...structureForm, startsOn: e.target.value })}
            />
            <Input
              label="Término da Legislatura"
              type="date"
              value={structureForm.endsOn}
              onChange={(e) => setStructureForm({ ...structureForm, endsOn: e.target.value })}
            />
          </div>
          <div className="space-y-2 rounded-lg border border-line bg-paper p-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={structureForm.includeVice2}
                onChange={(e) => setStructureForm({ ...structureForm, includeVice2: e.target.checked })}
                className="h-4 w-4 accent-[#176B52]"
              />
              <span>Manter 2º Vice-Presidente ativo (desmarque para Mesa de 4 cargos)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={structureForm.allowMesaReelection}
                onChange={(e) =>
                  setStructureForm({ ...structureForm, allowMesaReelection: e.target.checked })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
              <span>Permitir reeleição imediata para o mesmo cargo da Mesa</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="outline" size="sm" onClick={() => setStructureModalOrg(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Estrutura"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Delete Org Confirmation */}
      <Modal
        isOpen={!!deleteOrgTarget}
        onClose={() => setDeleteOrgTarget(null)}
        title="Excluir Organização"
        description="Esta ação apaga permanentemente a organização e todos os dados vinculados."
        size="md"
      >
        <form onSubmit={handleDeleteOrg} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <p className="text-ink">
            Digite o slug exato <code className="font-mono font-bold">{deleteOrgTarget?.slug}</code> para confirmar a exclusão de{" "}
            <strong>{deleteOrgTarget?.name}</strong>.
          </p>
          <Input
            label="Slug de Confirmação *"
            value={deleteConfirmSlug}
            onChange={(e) => setDeleteConfirmSlug(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteOrgTarget(null)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={saving || deleteConfirmSlug.trim().toLowerCase() !== (deleteOrgTarget?.slug || "").toLowerCase()}
              className="bg-red text-white hover:bg-red/90"
            >
              Excluir Definitivamente
            </Button>
          </div>
        </form>
      </Modal>
    </MasterShell>
  );
}
