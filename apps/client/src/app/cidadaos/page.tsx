"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  FilterChip,
  Button,
  ResponsiveTable,
  Avatar,
  Modal,
  Input,
  Textarea,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import {
  Users,
  Plus,
  Search,
  Phone,
  Mail,
  MapPin,
  Tag,
  MessageSquare,
  Clock,
  UserCheck,
  Building,
  Download,
  ShieldAlert,
  Trash2,
  RefreshCw,
  Edit2,
} from "lucide-react";
import { type DemoCitizen } from "../../lib/types/domain";
import { citizenSchema, validateForm } from "../../lib/validation/schemas";
import {
  createCitizenAction,
  updateCitizenAction,
  deleteCitizen,
} from "../../lib/actions/cabinet-management";

function parseTagList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    )
  );
}

function normalizeCitizenRow(
  row: Record<string, any>,
  demandsCount = 0
): DemoCitizen {
  const safeName = typeof row.name === "string" && row.name.trim() ? row.name : "Munícipe";
  return {
    id: String(row.id),
    organization_id: String(row.organization_id || ""),
    name: safeName,
    display_name: safeName,
    phone: typeof row.phone === "string" ? row.phone : "",
    email: typeof row.email === "string" ? row.email : null,
    preferred_channel: (row.preferred_channel || "phone") as DemoCitizen["preferred_channel"],
    neighborhood: typeof row.neighborhood === "string" ? row.neighborhood : "",
    city: typeof row.city === "string" ? row.city : "",
    state: typeof row.state === "string" ? row.state : "",
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: typeof row.notes === "string" ? row.notes : "",
    status: (row.status || "active") as DemoCitizen["status"],
    demands_count: demandsCount,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || new Date().toISOString()),
  };
}

export default function CidadaosPage() {
  const { organization, role } = useOrganization();
  const isLeader =
    role === "parliamentarian" ||
    role === "chief_of_staff" ||
    role === "owner" ||
    role === "admin";
  const [citizens, setCitizens] = useState<DemoCitizen[]>([]);
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState("all");
  const [uiState, setUiState] = useState<"normal" | "loading" | "empty" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCitizen, setSelectedCitizen] = useState<DemoCitizen | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lgpdBusy, setLgpdBusy] = useState(false);
  const [lgpdFeedback, setLgpdFeedback] = useState<string | null>(null);
  const [anonymizeReason, setAnonymizeReason] = useState("");
  const [showAnonymizeConfirm, setShowAnonymizeConfirm] = useState(false);
  const [crmDemands, setCrmDemands] = useState<
    Array<{ id: string; protocol: string; title: string; status: string; priority: string; created_at: string }>
  >([]);
  const [loadingCrm, setLoadingCrm] = useState(false);
  const [editingCitizen, setEditingCitizen] = useState<DemoCitizen | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editNeighborhood, setEditNeighborhood] = useState("");
  const [editChannel, setEditChannel] = useState("phone");
  const [editTagInput, setEditTagInput] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  // Form State
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [preferredChannel, setPreferredChannel] = useState("phone");
  const [tagInput, setTagInput] = useState("Liderança Comunitária");
  const [notes, setNotes] = useState("");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const loadCitizens = useCallback(async () => {
    if (!organization?.id) return;
    setUiState("loading");
    setLoadError(null);
    const supabase = createClient();

    const [citizensRes, demandsRes] = await Promise.all([
      supabase
        .from("citizens")
        .select("*")
        .eq("organization_id", organization.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("demands")
        .select("citizen_id")
        .eq("organization_id", organization.id)
        .not("citizen_id", "is", null),
    ]);

    if (citizensRes.error) {
      setLoadError(citizensRes.error.message || "Falha ao carregar munícipes.");
      setUiState("error");
      return;
    }

    const counts = new Map<string, number>();
    for (const d of demandsRes.data ?? []) {
      const cid = (d as { citizen_id?: string | null }).citizen_id;
      if (cid) counts.set(cid, (counts.get(cid) ?? 0) + 1);
    }

    const normalized = (citizensRes.data ?? []).map((row) =>
      normalizeCitizenRow(row as Record<string, any>, counts.get(String(row.id)) ?? 0)
    );
    setCitizens(normalized);
    setUiState(normalized.length === 0 ? "empty" : "normal");
  }, [organization?.id]);

  useEffect(() => {
    void loadCitizens();
  }, [loadCitizens]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedCitizen?.id || !isPersistedUuid(selectedCitizen.id)) {
      setCrmDemands([]);
      return;
    }
    setLoadingCrm(true);
    const orgQuery = organization?.id ? `?organizationId=${encodeURIComponent(organization.id)}` : "";
    fetch(`/api/crm/citizen/${selectedCitizen.id}${orgQuery}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (!cancelled && Array.isArray(payload?.demands)) {
          setCrmDemands(payload.demands);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingCrm(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCitizen?.id, organization?.id]);

  const filteredCitizens = citizens.filter((c) => {
    const q = search.toLowerCase();
    const tags = Array.isArray(c.tags) ? c.tags : [];
    const matchSearch =
      !q ||
      (c.name || "").toLowerCase().includes(q) ||
      (c.neighborhood || "").toLowerCase().includes(q) ||
      (c.phone || "").includes(search) ||
      Boolean(c.email && c.email.toLowerCase().includes(q));

    const matchTag =
      tagFilter === "all" ||
      tags.some((t) => String(t).toLowerCase().includes(tagFilter.toLowerCase()));

    return matchSearch && matchTag;
  });

  const handleCreateCitizen = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const result = validateForm(citizenSchema, {
      name,
      phone,
      email: email || null,
      neighborhood,
      preferred_channel: preferredChannel as any,
      tags: parseTagList(tagInput),
      notes,
    });

    if (!result.success) {
      setFormErrors(result.errors);
      return;
    }

    if (!organization?.id) {
      setSubmitError("Mandato ativo não identificado.");
      return;
    }

    setIsSaving(true);
    try {
      const res = await createCitizenAction(organization.id, {
        name: result.data.name,
        phone: result.data.phone,
        email: result.data.email || null,
        neighborhood: result.data.neighborhood,
        preferred_channel: result.data.preferred_channel,
        tags: result.data.tags,
        notes: result.data.notes || null,
        city: organization.municipality || null,
        state: organization.state || null,
      });

      if (!res.success || !res.data) {
        if ("errors" in res && res.errors) {
          setFormErrors(res.errors as Record<string, string>);
        }
        setSubmitError(res.error || "Não foi possível salvar o munícipe.");
        return;
      }

      const persisted = normalizeCitizenRow(res.data as Record<string, any>, 0);
      setCitizens((prev) => [persisted, ...prev]);
      setSelectedCitizen(persisted);
      setUiState("normal");
      setIsNewModalOpen(false);
      setName("");
      setPhone("");
      setEmail("");
      setNeighborhood("");
      setNotes("");
      setFormErrors({});
      setSubmitError(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteCitizen = async (citizen: DemoCitizen) => {
    if (!organization?.id || !isPersistedUuid(citizen.id)) return;
    if (!confirm(`Tem certeza que deseja excluir permanentemente o cadastro de ${citizen.name}?`)) {
      return;
    }
    setLgpdBusy(true);
    setLgpdFeedback(null);
    try {
      const res = await deleteCitizen(organization.id, citizen.id);
      if (!res.success) {
        setLgpdFeedback(res.error || "Não foi possível remover o registro.");
        return;
      }
      setCitizens((prev) => {
        const next = prev.filter((c) => c.id !== citizen.id);
        if (next.length === 0) setUiState("empty");
        return next;
      });
      setSelectedCitizen(null);
    } finally {
      setLgpdBusy(false);
    }
  };

  const openEditCitizen = (citizen: DemoCitizen) => {
    setEditError(null);
    setEditingCitizen(citizen);
    setEditName(citizen.name || "");
    setEditPhone(citizen.phone || "");
    setEditEmail(citizen.email || "");
    setEditNeighborhood(citizen.neighborhood || "");
    setEditChannel(citizen.preferred_channel || "phone");
    setEditTagInput((citizen.tags || []).join(", "));
    setEditNotes(citizen.notes || "");
  };

  const handleSaveEditCitizen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCitizen || !organization?.id) return;
    const parsed = validateForm(citizenSchema, {
      name: editName,
      phone: editPhone,
      email: editEmail || null,
      neighborhood: editNeighborhood,
      preferred_channel: editChannel as any,
      tags: parseTagList(editTagInput),
      notes: editNotes,
    });
    if (!parsed.success) {
      setEditError(Object.values(parsed.errors)[0] || "Dados inválidos.");
      return;
    }
    setIsUpdating(true);
    setEditError(null);
    try {
      const res = await updateCitizenAction(organization.id, editingCitizen.id, {
        name: parsed.data.name,
        phone: parsed.data.phone,
        email: parsed.data.email || null,
        neighborhood: parsed.data.neighborhood,
        preferred_channel: parsed.data.preferred_channel,
        tags: parsed.data.tags,
        notes: parsed.data.notes || null,
        city: organization.municipality || null,
        state: organization.state || null,
      });
      if (!res.success || !res.data) {
        setEditError(res.error || "Não foi possível salvar as alterações.");
        return;
      }
      const updated = normalizeCitizenRow(res.data as Record<string, any>, editingCitizen.demands_count);
      setCitizens((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setSelectedCitizen(updated);
      setEditingCitizen(null);
    } finally {
      setIsUpdating(false);
    }
  };

  const isPersistedUuid = (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

  const handleExportLgpd = async (citizen: DemoCitizen) => {
    if (!isPersistedUuid(citizen.id)) {
      setLgpdFeedback("Registro ainda não sincronizado com o banco de dados.");
      return;
    }
    setLgpdBusy(true);
    setLgpdFeedback(null);
    try {
      const params = new URLSearchParams({ citizenId: citizen.id });
      if (organization?.id) params.set("organizationId", organization.id);
      const res = await fetch(`/api/lgpd/citizen-rights?${params.toString()}`);
      const payload = await res.json();
      if (!res.ok) {
        setLgpdFeedback(payload?.error || "Falha ao exportar dados do titular.");
        return;
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lgpd-titular-${citizen.id.slice(0, 8)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setLgpdFeedback("Dados exportados com sucesso (Art. 18 LGPD).");
    } catch {
      setLgpdFeedback("Erro de conexão ao exportar dados.");
    } finally {
      setLgpdBusy(false);
    }
  };

  const handleAnonymizeLgpd = async (citizen: DemoCitizen) => {
    if (!isPersistedUuid(citizen.id)) {
      setLgpdFeedback("Registro ainda não sincronizado com o banco de dados.");
      return;
    }
    if (anonymizeReason.trim().length < 5) {
      setLgpdFeedback("Informe um motivo com ao menos 5 caracteres.");
      return;
    }
    setLgpdBusy(true);
    setLgpdFeedback(null);
    try {
      const res = await fetch("/api/lgpd/citizen-rights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "anonymize",
          citizenId: citizen.id,
          ...(organization?.id ? { organizationId: organization.id } : {}),
          reason: anonymizeReason.trim(),
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setLgpdFeedback(payload?.error || "Não foi possível anonimizar o titular.");
        return;
      }
      const updatedCitizen: DemoCitizen = {
        ...citizen,
        name: "Titular Anonimizado (LGPD)",
        display_name: "Titular Anonimizado (LGPD)",
        phone: "",
        email: null,
        tags: [],
        notes: `[Anonimizado conforme Art. 18 da LGPD | Motivo: ${anonymizeReason.trim()}]`,
        status: "inactive",
      };
      setCitizens((prev) => prev.map((c) => (c.id === citizen.id ? updatedCitizen : c)));
      setSelectedCitizen(updatedCitizen);
      setShowAnonymizeConfirm(false);
      setAnonymizeReason("");
      setLgpdFeedback("Titular anonimizado com segurança.");
    } catch {
      setLgpdFeedback("Erro de conexão ao processar anonimização.");
    } finally {
      setLgpdBusy(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "CRM de Cidadãos", current: true },
      ]}
      topbarActions={
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Novo Munícipe
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Cabeçalho do CRM */}
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 shrink-0" />
            <span>
              <strong>CRM Parlamentar</strong> — Base de relacionamento comunitário, histórico de lideranças e perfil de munícipes.
            </span>
          </div>
          <Button size="sm" variant="ghost" onClick={loadCitizens} className="whitespace-nowrap shrink-0">
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Atualizar
          </Button>
        </div>

        {/* Resumo de Indicadores do CRM */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 bg-white rounded-lg border border-line">
            <div className="text-[11px] text-muted font-medium">Total de Munícipes</div>
            <div className="text-xl font-bold font-heading text-ink">{citizens.length}</div>
            <div className="text-[10px] text-green font-medium">Base ativa no mandato</div>
          </div>
          <div className="p-3 bg-white rounded-lg border border-line">
            <div className="text-[11px] text-muted font-medium">Contato Telefônico</div>
            <div className="text-xl font-bold font-heading text-ink">
              {citizens.filter((c) => c.preferred_channel === "phone" || c.preferred_channel === "whatsapp").length}
            </div>
            <div className="text-[10px] text-muted">Atendimento direto</div>
          </div>
          <div className="p-3 bg-white rounded-lg border border-line">
            <div className="text-[11px] text-muted font-medium">Lideranças Mapeadas</div>
            <div className="text-xl font-bold font-heading text-ink">
              {citizens.filter((c) => (c.tags ?? []).some((t) => String(t).includes("Liderança"))).length}
            </div>
            <div className="text-[10px] text-amber-600 font-medium">Contatos prioritários</div>
          </div>
          <div className="p-3 bg-white rounded-lg border border-line">
            <div className="text-[11px] text-muted font-medium">Bairros Alcançados</div>
            <div className="text-xl font-bold font-heading text-ink">
              {new Set(citizens.map((c) => c.neighborhood).filter(Boolean)).size}
            </div>
            <div className="text-[10px] text-muted">Presença territorial</div>
          </div>
        </div>

        {/* Filtros e Busca */}
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
              <input
                type="text"
                placeholder="Buscar por nome do cidadão, telefone, e-mail ou bairro..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-white focus:outline-none focus:ring-1 focus:ring-green"
              />
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-line text-xs flex-wrap">
              <span className="text-muted font-medium mr-1 flex items-center gap-1">
                <Tag className="h-3 w-3" /> Filtrar por Perfil:
              </span>
              <FilterChip label={`Todos (${citizens.length})`} active={tagFilter === "all"} onClick={() => setTagFilter("all")} />
              <FilterChip label="Lideranças Comunitárias" active={tagFilter === "liderança"} onClick={() => setTagFilter("liderança")} />
              <FilterChip label="Comunitário" active={tagFilter === "comunitário"} onClick={() => setTagFilter("comunitário")} />
              <FilterChip label="Saúde" active={tagFilter === "saúde"} onClick={() => setTagFilter("saúde")} />
              <FilterChip label="Educação" active={tagFilter === "educação"} onClick={() => setTagFilter("educação")} />
              <FilterChip label="Comerciante" active={tagFilter === "comerciante"} onClick={() => setTagFilter("comerciante")} />
            </div>
          </CardContent>
        </Card>

        {/* Estados Especiais */}
        {uiState === "loading" && (
          <div className="space-y-3">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        )}

        {uiState === "empty" && (
          <EmptyState
            title="Nenhum munícipe cadastrado"
            description="Não encontramos registros correspondentes à busca na base do mandato."
            actionLabel="Cadastrar Primeiro Munícipe"
            onAction={() => setIsNewModalOpen(true)}
          />
        )}

        {uiState === "error" && (
          <ErrorState
            title="Erro ao carregar lista de cidadãos"
            message={loadError || "Não foi possível sincronizar o CRM no momento."}
            retryLabel="Tentar Novamente"
            onRetry={loadCitizens}
          />
        )}

        {/* Tabela Principal de Munícipes */}
        {uiState === "normal" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 min-w-0">
            <div className={selectedCitizen ? "lg:col-span-2 min-w-0" : "lg:col-span-3 min-w-0"}>
              <Card>
                <CardHeader className="py-3 px-4 border-b border-line flex flex-row items-center justify-between">
                  <CardTitle className="text-sm font-semibold">
                    Cidadãos Cadastrados ({filteredCitizens.length})
                  </CardTitle>
                </CardHeader>
                <div className="p-3 md:p-0">
                  <ResponsiveTable
                    data={filteredCitizens}
                    keyExtractor={(c) => c.id}
                    emptyMessage="Nenhum munícipe encontrado para os filtros aplicados."
                    onRowClick={(c) => setSelectedCitizen(c)}
                    rowClassName={(c) =>
                      selectedCitizen?.id === c.id ? "bg-mint/30 font-medium" : ""
                    }
                    cardClassName={(c) =>
                      selectedCitizen?.id === c.id ? "border-green bg-mint/20" : ""
                    }
                    columns={[
                      {
                        key: "name",
                        header: "Munícipe",
                        mobileRole: "title",
                        cell: (citizen) => (
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar name={citizen.name} size="sm" />
                            <div className="min-w-0">
                              <div className="font-semibold text-ink text-sm truncate">{citizen.name}</div>
                              <div className="text-[11px] text-muted">Cadastrado no mandato</div>
                            </div>
                          </div>
                        ),
                      },
                      {
                        key: "contact",
                        header: "Contato",
                        mobileLabel: "Contato",
                        cell: (citizen) => (
                          <div className="space-y-0.5">
                            <div className="text-xs text-ink font-mono flex items-center justify-end md:justify-start gap-1">
                              <Phone className="h-3 w-3 text-muted shrink-0" />{" "}
                              <span>{citizen.phone || "Não informado"}</span>
                            </div>
                            {citizen.email && (
                              <div className="text-[11px] text-muted flex items-center justify-end md:justify-start gap-1 truncate">
                                <Mail className="h-3 w-3 text-muted shrink-0" />{" "}
                                <span className="truncate">{citizen.email}</span>
                              </div>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: "neighborhood",
                        header: "Localidade",
                        mobileLabel: "Localidade",
                        cell: (citizen) => (
                          <div>
                            <div className="text-xs text-ink flex items-center justify-end md:justify-start gap-1">
                              <MapPin className="h-3 w-3 text-muted shrink-0" />{" "}
                              <span>{citizen.neighborhood || "Não informado"}</span>
                            </div>
                            {(citizen.city || citizen.state) && (
                              <div className="text-[10px] text-muted">
                                {[citizen.city, citizen.state].filter(Boolean).join(" / ")}
                              </div>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: "tags",
                        header: "Tags / Perfil",
                        mobileRole: "badge",
                        cell: (citizen) => (
                          <div className="flex flex-wrap gap-1 justify-end md:justify-start">
                            {(citizen.tags ?? []).map((t) => (
                              <Badge key={t} variant={String(t).includes("Liderança") ? "amber" : "neutral"}>
                                {t}
                              </Badge>
                            ))}
                          </div>
                        ),
                      },
                      {
                        key: "demands",
                        header: "Demandas",
                        mobileLabel: "Demandas",
                        cell: (citizen) => (
                          <span className="font-semibold text-green text-xs">
                            {citizen.demands_count} registradas
                          </span>
                        ),
                      },
                      {
                        key: "actions",
                        header: "Ação",
                        headerClassName: "text-right",
                        className: "text-right",
                        mobileRole: "actions",
                        cell: (citizen) => (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedCitizen(citizen);
                            }}
                          >
                            Ver Perfil
                          </Button>
                        ),
                      },
                    ]}
                  />
                </div>
              </Card>
            </div>

            {/* Painel Lateral com Detalhes do Munícipe */}
            {selectedCitizen && (
              <div className="lg:col-span-1">
                <Card className="sticky top-20 border-green/30 shadow-sm">
                  <CardHeader className="py-3 px-4 border-b border-line bg-mint/20 flex flex-row items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Avatar name={selectedCitizen.name} size="sm" />
                      <div>
                        <CardTitle className="text-sm font-semibold text-ink">
                          {selectedCitizen.name}
                        </CardTitle>
                        <div className="text-[11px] text-muted">{selectedCitizen.neighborhood || "Bairro não informado"}</div>
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedCitizen(null)}>
                      ✕
                    </Button>
                  </CardHeader>
                  <CardContent className="p-4 space-y-4 text-xs">
                    <div>
                      <div className="text-muted font-medium mb-1">Tags e Categorização:</div>
                      <div className="flex flex-wrap gap-1">
                        {(selectedCitizen.tags ?? []).length === 0 ? (
                          <span className="text-[11px] text-muted">Sem tags atribuídas</span>
                        ) : (
                          selectedCitizen.tags.map((t) => (
                            <Badge key={t} variant="green">
                              {t}
                            </Badge>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="p-2.5 bg-paper rounded border border-line space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Telefone:</span>
                        <span className="font-mono font-medium text-ink">{selectedCitizen.phone || "Não informado"}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted">E-mail:</span>
                        <span className="text-ink">{selectedCitizen.email || "Não informado"}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Canal preferido:</span>
                        <Badge variant="blue" className="capitalize">
                          {selectedCitizen.preferred_channel}
                        </Badge>
                      </div>
                    </div>

                    {selectedCitizen.notes && (
                      <div>
                        <div className="text-muted font-medium mb-1">Anotações do Gabinete:</div>
                        <p className="p-2 bg-paper rounded border border-line text-ink leading-relaxed">
                          {selectedCitizen.notes}
                        </p>
                      </div>
                    )}

                    <div className="p-2.5 bg-mint/30 rounded border border-green/20 space-y-2">
                      <div className="text-green font-semibold flex items-center gap-1.5">
                        <MessageSquare className="h-3.5 w-3.5" /> Histórico 360° no Mandato
                      </div>
                      <div className="text-[11px] text-ink">
                        Este munícipe possui <strong>{selectedCitizen.demands_count} atendimentos</strong> vinculados ao seu cadastro.
                      </div>
                      {loadingCrm ? (
                        <p className="text-[11px] text-muted">Consultando demandas vinculadas...</p>
                      ) : crmDemands.length > 0 ? (
                        <div className="space-y-1 max-h-36 overflow-y-auto">
                          {crmDemands.map((d) => (
                            <div key={d.id} className="p-1.5 rounded bg-white border border-green/15 text-[11px] flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-ink">
                                <span className="font-mono text-green mr-1">{d.protocol}</span>
                                {d.title}
                              </span>
                              <Badge variant="neutral" className="shrink-0 capitalize">
                                {d.status}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="pt-3 border-t border-line space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        Ações &amp; Governança LGPD (Art. 18)
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {isPersistedUuid(selectedCitizen.id) && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => openEditCitizen(selectedCitizen)}
                          >
                            <Edit2 className="h-3.5 w-3.5 mr-1" /> Editar
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={lgpdBusy}
                          onClick={() => handleExportLgpd(selectedCitizen)}
                        >
                          <Download className="h-3.5 w-3.5 mr-1" /> Exportar Dados
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={lgpdBusy}
                          className="text-red-700 hover:bg-red-50"
                          onClick={() => {
                            setShowAnonymizeConfirm((v) => !v);
                            setLgpdFeedback(null);
                          }}
                        >
                          <ShieldAlert className="h-3.5 w-3.5 mr-1" /> Anonimizar
                        </Button>
                        {isLeader && isPersistedUuid(selectedCitizen.id) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={lgpdBusy}
                            className="text-red-700 hover:bg-red-50"
                            onClick={() => handleDeleteCitizen(selectedCitizen)}
                          >
                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Excluir
                          </Button>
                        )}
                      </div>

                      {showAnonymizeConfirm && (
                        <div className="p-2.5 rounded border border-red-200 bg-red-50/70 space-y-2">
                          <p className="text-[11px] text-red-900">
                            Esta ação remove dados pessoais identificáveis preservando protocolos de atendimento.
                          </p>
                          <Input
                            value={anonymizeReason}
                            onChange={(e) => setAnonymizeReason(e.target.value)}
                            placeholder="Motivo / Nº da solicitação do titular..."
                          />
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setShowAnonymizeConfirm(false)}
                            >
                              Cancelar
                            </Button>
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={lgpdBusy}
                              onClick={() => handleAnonymizeLgpd(selectedCitizen)}
                            >
                              Confirmar Anonimização
                            </Button>
                          </div>
                        </div>
                      )}

                      {lgpdFeedback && (
                        <p className="text-[11px] text-ink bg-paper p-2 rounded border border-line">
                          {lgpdFeedback}
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal de Novo Munícipe */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Cadastrar Novo Munícipe no CRM"
      >
        <form onSubmit={handleCreateCitizen} className="space-y-4 text-xs">
          <div>
            <label className="font-semibold block mb-1">Nome Completo *</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Maria Aparecida de Oliveira"
              error={formErrors.name}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Telefone de Contato *</label>
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(38) 99999-0000"
                error={formErrors.phone}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">E-mail (opcional)</label>
              <Input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="cidadao@exemplo.com.br"
                error={formErrors.email}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Bairro *</label>
              <Input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Ex.: Centro"
                error={formErrors.neighborhood}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Canal Preferencial *</label>
              <Select
                value={preferredChannel}
                onChange={(e) => setPreferredChannel(e.target.value)}
                options={[
                  { value: "phone", label: "Ligação / Mensagem" },
                  { value: "whatsapp", label: "Mensagem Direta (Tel.)" },
                  { value: "email", label: "E-mail" },
                  { value: "in_person", label: "Presencial no Gabinete" },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Perfis / Tags (separadas por vírgula)</label>
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="Ex.: Liderança Comunitária, Saúde"
            />
            <div className="flex flex-wrap gap-1 mt-1.5">
              {["Liderança Comunitária", "Comunitário", "Saúde", "Educação", "Comerciante"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    const current = parseTagList(tagInput);
                    if (!current.includes(preset)) {
                      setTagInput([...current, preset].join(", "));
                    }
                  }}
                  className="text-[10px] px-2 py-0.5 rounded border border-line bg-paper hover:bg-mint/40 text-ink cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Observações do Gabinete</label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Histórico da liderança, demandas habituais ou particularidades..."
              rows={3}
            />
          </div>

          {submitError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
              {submitError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsNewModalOpen(false)} disabled={isSaving}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={isSaving}>
              {isSaving ? "Salvando..." : "Salvar Munícipe"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal de Edição de Munícipe */}
      <Modal
        isOpen={!!editingCitizen}
        onClose={() => setEditingCitizen(null)}
        title={`Editar Munícipe — ${editingCitizen?.name ?? ""}`}
      >
        <form onSubmit={handleSaveEditCitizen} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
              {editError}
            </div>
          )}
          <div>
            <label className="font-semibold block mb-1">Nome Completo *</label>
            <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Telefone de Contato *</label>
              <Input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">E-mail (opcional)</label>
              <Input value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Bairro *</label>
              <Input value={editNeighborhood} onChange={(e) => setEditNeighborhood(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Canal Preferencial *</label>
              <Select
                value={editChannel}
                onChange={(e) => setEditChannel(e.target.value)}
                options={[
                  { value: "phone", label: "Ligação / Mensagem" },
                  { value: "whatsapp", label: "Mensagem Direta (Tel.)" },
                  { value: "email", label: "E-mail" },
                  { value: "in_person", label: "Presencial no Gabinete" },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Perfis / Tags (separadas por vírgula)</label>
            <Input
              value={editTagInput}
              onChange={(e) => setEditTagInput(e.target.value)}
              placeholder="Ex.: Liderança Comunitária, Comerciante"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Observações do Gabinete</label>
            <Textarea rows={3} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingCitizen(null)} disabled={isUpdating}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={isUpdating}>
              {isUpdating ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
