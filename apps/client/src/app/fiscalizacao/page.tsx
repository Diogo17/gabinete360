"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import {
  Card,
  Badge,
  FilterChip,
  Button,
  Modal,
  Input,
  Textarea,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import {
  Search,
  Plus,
  MapPin,
  Calendar,
  AlertTriangle,
  Building,
  Edit2,
  Trash2,
  Sparkles,
} from "lucide-react";
import {
  createInspectionCaseAction,
  updateInspectionStatusAction,
  updateInspectionCaseAction,
  deleteInspectionCaseAction,
} from "../../lib/actions/cabinet-management";

type DbInspectionStatus =
  | "draft"
  | "planned"
  | "in_progress"
  | "report_pending"
  | "referred"
  | "concluded"
  | "archived";

type DbInspectionPriority = "low" | "normal" | "high" | "urgent";

interface InspectionCaseRow {
  id: string;
  case_number: string;
  title: string;
  target_entity: string;
  location_text: string | null;
  status: DbInspectionStatus;
  priority: DbInspectionPriority;
  findings: string | null;
  action_taken: string | null;
  opened_at: string;
  created_at: string;
}

const STATUS_LABELS: Record<DbInspectionStatus, string> = {
  draft: "Rascunho",
  planned: "Planejada",
  in_progress: "Em Averiguação",
  report_pending: "Relatório Pendente",
  referred: "Ofício Encaminhado",
  concluded: "Concluída",
  archived: "Arquivada",
};

const STATUS_BADGE: Record<DbInspectionStatus, "neutral" | "amber" | "blue" | "green"> = {
  draft: "neutral",
  planned: "neutral",
  in_progress: "amber",
  report_pending: "amber",
  referred: "blue",
  concluded: "green",
  archived: "neutral",
};

function normalizeInspectionStatus(raw: unknown): DbInspectionStatus {
  if (
    raw === "draft" ||
    raw === "planned" ||
    raw === "in_progress" ||
    raw === "report_pending" ||
    raw === "referred" ||
    raw === "concluded" ||
    raw === "archived"
  ) {
    return raw;
  }
  return "in_progress";
}

function mapInspectionRow(row: Record<string, any>): InspectionCaseRow {
  return {
    id: String(row.id),
    case_number: String(row.case_number || "FISC-S/N"),
    title: String(row.title || ""),
    target_entity: String(row.target_entity || "Órgão não informado"),
    location_text: typeof row.location_text === "string" ? row.location_text : null,
    status: normalizeInspectionStatus(row.status),
    priority:
      row.priority === "low" || row.priority === "high" || row.priority === "urgent"
        ? row.priority
        : "normal",
    findings: typeof row.findings === "string" ? row.findings : null,
    action_taken: typeof row.action_taken === "string" ? row.action_taken : null,
    opened_at: String(row.opened_at || row.created_at || new Date().toISOString()),
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

export default function FiscalizacaoPage() {
  const { organization, isLeadership: isLeader, isLoading: isOrgLoading } = useOrganization();
  const [cases, setCases] = useState<InspectionCaseRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalCases, setTotalCases] = useState(0);
  const CASE_PAGE_SIZE = 20;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Edit Form
  const [editingCase, setEditingCase] = useState<InspectionCaseRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editEntity, setEditEntity] = useState("");
  const [editNeighborhood, setEditNeighborhood] = useState("");
  const [editPriority, setEditPriority] = useState<DbInspectionPriority>("normal");
  const [editStatus, setEditStatus] = useState<DbInspectionStatus>("in_progress");
  const [editFindings, setEditFindings] = useState("");
  const [editActionTaken, setEditActionTaken] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Form
  const [title, setTitle] = useState("");
  const [entity, setEntity] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [priority, setPriority] = useState<DbInspectionPriority>("normal");
  const [findings, setFindings] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const loadCases = useCallback(async () => {
    if (isOrgLoading) return;
    if (!organization?.id) {
      setCases([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const supabase = createClient();
    const from = (page - 1) * CASE_PAGE_SIZE;
    const to = from + CASE_PAGE_SIZE - 1;
    const { data, error, count } = await supabase
      .from("inspection_cases")
      .select("*", { count: "exact" })
      .eq("organization_id", organization.id)
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      setLoadError(error.message || "Falha ao carregar ações fiscalizatórias.");
      setLoading(false);
      return;
    }

    setTotalCases(count ?? (data?.length ?? 0));
    setCases((data ?? []).map((row) => mapInspectionRow(row as Record<string, any>)));
    setLoading(false);
  }, [organization?.id, isOrgLoading, page]);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const filteredCases = cases.filter((c) => {
    const matchStatus = statusFilter === "all" || c.status === statusFilter;
    const q = search.trim().toLowerCase();
    if (!q) return matchStatus;
    const matchSearch =
      c.case_number.toLowerCase().includes(q) ||
      c.title.toLowerCase().includes(q) ||
      c.target_entity.toLowerCase().includes(q) ||
      (c.location_text || "").toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!organization?.id) {
      setFormError("Mandato ativo não identificado.");
      return;
    }

    setIsSaving(true);
    try {
      const res = await createInspectionCaseAction(organization.id, {
        title,
        target_entity: entity,
        location_text: neighborhood,
        priority,
        findings,
      });

      if (!res.success || !res.data) {
        setFormError(res.error || "Não foi possível registrar a fiscalização.");
        return;
      }

      const persisted = mapInspectionRow(res.data as Record<string, any>);
      setCases((prev) => [persisted, ...prev]);
      setIsNewModalOpen(false);
      setTitle("");
      setEntity("");
      setNeighborhood("");
      setPriority("normal");
      setFindings("");
      setFormError(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdateStatus = async (item: InspectionCaseRow, nextStatus: DbInspectionStatus) => {
    if (!organization?.id) return;
    setActionError(null);
    setBusyCaseId(item.id);
    try {
      const actionNote =
        item.action_taken?.trim()
          ? undefined
          : nextStatus === "referred"
            ? "Ofício ou requerimento formal encaminhado ao órgão competente."
            : nextStatus === "concluded"
              ? "Fiscalização concluída e encerrada com registro final."
              : undefined;

      const res = await updateInspectionStatusAction(
        organization.id,
        item.id,
        nextStatus,
        actionNote
      );

      if (!res.success || !res.data) {
        setActionError(res.error || "Não foi possível atualizar a situação da vistoria.");
        return;
      }

      const updated = mapInspectionRow(res.data as Record<string, any>);
      setCases((prev) => prev.map((c) => (c.id === item.id ? updated : c)));
    } finally {
      setBusyCaseId(null);
    }
  };

  const openEditCase = (c: InspectionCaseRow) => {
    setEditError(null);
    setEditingCase(c);
    setEditTitle(c.title);
    setEditEntity(c.target_entity);
    setEditNeighborhood(c.location_text || "");
    setEditPriority(c.priority);
    setEditStatus(c.status);
    setEditFindings(c.findings || "");
    setEditActionTaken(c.action_taken || "");
  };

  const handleSaveEditCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCase || !organization?.id) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await updateInspectionCaseAction(organization.id, editingCase.id, {
        title: editTitle,
        target_entity: editEntity,
        location_text: editNeighborhood,
        priority: editPriority,
        status: editStatus,
        findings: editFindings,
        action_taken: editActionTaken,
      });
      if (!res.success || !res.data) {
        setEditError(res.error || "Não foi possível atualizar o registro de fiscalização.");
        return;
      }
      const updated = mapInspectionRow(res.data as Record<string, any>);
      setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setEditingCase(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteCase = async (c: InspectionCaseRow) => {
    if (!organization?.id || !isLeader) return;
    if (!confirm(`Confirmar exclusão definitiva do processo ${c.case_number} — ${c.title}?`)) return;
    setBusyCaseId(c.id);
    setActionError(null);
    try {
      const res = await deleteInspectionCaseAction(organization.id, c.id);
      if (!res.success) {
        setActionError(res.error || "Não foi possível excluir a fiscalização.");
        return;
      }
      setCases((prev) => prev.filter((item) => item.id !== c.id));
    } finally {
      setBusyCaseId(null);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Fiscalização Parlamentar", current: true },
      ]}
      topbarActions={
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Nova Fiscalização
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4" />
            <span>
              <strong>Dever Constitucional de Fiscalização</strong> — Registro de visitas fiscalizatórias a obras, postos de saúde, escolas e contratos públicos.
            </span>
          </div>
        </div>

        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <input
              type="text"
              placeholder="Buscar por número, título, órgão fiscalizado ou bairro..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-white focus:outline-none focus:ring-1 focus:ring-green"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <FilterChip label={`Todos (${cases.length})`} active={statusFilter === "all"} onClick={() => setStatusFilter("all")} />
            <FilterChip label="Rascunho" active={statusFilter === "draft"} onClick={() => setStatusFilter("draft")} />
            <FilterChip label="Planejada" active={statusFilter === "planned"} onClick={() => setStatusFilter("planned")} />
            <FilterChip
              label={`Em Averiguação (${cases.filter((c) => c.status === "in_progress").length})`}
              active={statusFilter === "in_progress"}
              onClick={() => setStatusFilter("in_progress")}
            />
            <FilterChip label="Relatório Pendente" active={statusFilter === "report_pending"} onClick={() => setStatusFilter("report_pending")} />
            <FilterChip
              label={`Ofício Encaminhado (${cases.filter((c) => c.status === "referred").length})`}
              active={statusFilter === "referred"}
              onClick={() => setStatusFilter("referred")}
            />
            <FilterChip
              label={`Concluídas (${cases.filter((c) => c.status === "concluded").length})`}
              active={statusFilter === "concluded"}
              onClick={() => setStatusFilter("concluded")}
            />
            <FilterChip label="Arquivada" active={statusFilter === "archived"} onClick={() => setStatusFilter("archived")} />
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="font-semibold underline ml-2 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        ) : loadError ? (
          <ErrorState
            title="Erro ao carregar casos de fiscalização"
            message={loadError}
            retryLabel="Tentar novamente"
            onRetry={loadCases}
          />
        ) : filteredCases.length === 0 ? (
          <EmptyState
            title="Nenhuma diligência registrada"
            description="Registre vistorias em campo, acompanhamentos de contratos públicos ou encaminhamentos de ofícios."
            actionLabel="Nova Fiscalização"
            onAction={() => setIsNewModalOpen(true)}
          />
        ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredCases.map((c) => (
              <Card key={c.id} className="border-line p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono text-green font-bold">{c.case_number}</div>
                    <div className="text-sm font-semibold text-ink">{c.title}</div>
                  </div>
                  <Badge variant={STATUS_BADGE[c.status]}>
                    {STATUS_LABELS[c.status]}
                  </Badge>
                </div>

                <div className="text-xs space-y-1.5 text-muted">
                  <div className="flex items-center gap-1.5">
                    <Building className="h-3.5 w-3.5" /> <strong>Órgão/Alvo:</strong> {c.target_entity}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5" /> <strong>Local:</strong> {c.location_text || "Não informado"}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5" /> <strong>Data da Vistoria:</strong>{" "}
                    {new Date(c.opened_at).toLocaleDateString("pt-BR")}
                  </div>
                </div>

                {c.findings && (
                  <div className="p-2.5 bg-paper rounded border border-line text-xs space-y-1">
                    <div className="font-semibold text-ink flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Constatações:
                    </div>
                    <p className="text-muted leading-relaxed">{c.findings}</p>
                  </div>
                )}

                <div className="pt-2 border-t border-line text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-green font-medium">
                    {c.action_taken || "Vistoria em acompanhamento"}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={`Atualizar status de ${c.case_number}`}
                      value={c.status}
                      disabled={busyCaseId === c.id}
                      onChange={(e) => handleUpdateStatus(c, e.target.value as DbInspectionStatus)}
                      className="appearance-none text-[11px] border border-line rounded px-2.5 py-1 bg-paper text-ink cursor-pointer"
                    >
                      <option value="draft">Rascunho</option>
                      <option value="planned">Planejada</option>
                      <option value="in_progress">Em Averiguação</option>
                      <option value="report_pending">Relatório Pendente</option>
                      <option value="referred">Ofício Encaminhado</option>
                      <option value="concluded">Concluída</option>
                      <option value="archived">Arquivada</option>
                    </select>
                    <Link
                      href={`/ia?tab=document_generator&sourceType=inspection&sourceId=${c.id}&topic=${encodeURIComponent(
                        `${c.title}${c.target_entity ? ` (${c.target_entity})` : ""}${
                          c.location_text ? ` — ${c.location_text}` : ""
                        }`
                      )}`}
                      title="Gerar Pedido de Informações ou Ofício com IA"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-green/30 bg-mint/20 text-[11px] font-semibold text-green hover:bg-mint/40"
                    >
                      <Sparkles className="h-3 w-3" /> IA Doc
                    </Link>
                    <button
                      type="button"
                      onClick={() => openEditCase(c)}
                      title="Editar fiscalização"
                      className="p-1.5 rounded border border-line bg-paper text-muted hover:text-green cursor-pointer"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    {isLeader && (
                      <button
                        type="button"
                        disabled={busyCaseId === c.id}
                        onClick={() => handleDeleteCase(c)}
                        title="Excluir fiscalização"
                        className="p-1.5 rounded border border-line bg-paper text-muted hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
          {totalCases > CASE_PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted">
              <span>
                Página {page} de {Math.max(1, Math.ceil(totalCases / CASE_PAGE_SIZE))} ({totalCases} registros)
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Anterior
                </Button>
                <Button variant="outline" size="sm" disabled={page >= Math.ceil(totalCases / CASE_PAGE_SIZE)} onClick={() => setPage((p) => p + 1)}>
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </>
        )}
      </div>

      {/* Modal Nova Fiscalização */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Registrar Visita Fiscalizatória"
      >
        <form onSubmit={handleCreateCase} className="space-y-4 text-xs">
          <div>
            <label className="font-semibold block mb-1">Título da Ação de Fiscalização *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Vistoria no asfaltamento e drenagem da Rua 10"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Órgão / Contratada Fiscalizada *</label>
              <Input
                value={entity}
                onChange={(e) => setEntity(e.target.value)}
                placeholder="Ex.: Secretaria de Obras e Serviços Públicos"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Bairro / Região</label>
              <Input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Ex.: Centro ou Comunidade Rural"
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Prioridade</label>
            <Select
              value={priority}
              onChange={(e) => setPriority(e.target.value as DbInspectionPriority)}
              options={[
                { value: "low", label: "Baixa" },
                { value: "normal", label: "Normal" },
                { value: "high", label: "Alta" },
                { value: "urgent", label: "Urgente" },
              ]}
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Constatações da Visita (Achados)</label>
            <Textarea
              value={findings}
              onChange={(e) => setFindings(e.target.value)}
              placeholder="Descreva problemas observados, relatos de munícipes e evidências coletadas..."
              rows={3}
            />
          </div>

          {formError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsNewModalOpen(false)} disabled={isSaving}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={isSaving}>
              {isSaving ? "Registrando..." : "Registrar Ação"}
            </Button>
          </div>
        </form>
      </Modal>
      {/* Modal Editar Fiscalização */}
      <Modal
        isOpen={!!editingCase}
        onClose={() => setEditingCase(null)}
        title={`Editar Fiscalização ${editingCase?.case_number ?? ""}`}
      >
        <form onSubmit={handleSaveEditCase} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{editError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Título *</label>
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Órgão / Alvo *</label>
              <Input value={editEntity} onChange={(e) => setEditEntity(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Bairro / Local</label>
              <Input value={editNeighborhood} onChange={(e) => setEditNeighborhood(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prioridade</label>
              <Select
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as DbInspectionPriority)}
                options={[
                  { value: "low", label: "Baixa" },
                  { value: "normal", label: "Normal" },
                  { value: "high", label: "Alta" },
                  { value: "urgent", label: "Urgente" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Situação</label>
              <Select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as DbInspectionStatus)}
                options={[
                  { value: "draft", label: "Rascunho" },
                  { value: "planned", label: "Planejada" },
                  { value: "in_progress", label: "Em Averiguação" },
                  { value: "report_pending", label: "Relatório Pendente" },
                  { value: "referred", label: "Ofício Encaminhado" },
                  { value: "concluded", label: "Concluída" },
                  { value: "archived", label: "Arquivada" },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Constatações da Visita</label>
            <Textarea rows={3} value={editFindings} onChange={(e) => setEditFindings(e.target.value)} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Providência / Encaminhamento Realizado</label>
            <Input value={editActionTaken} onChange={(e) => setEditActionTaken(e.target.value)} placeholder="Ex.: Ofício 042/2026 protocolado na Secretaria de Obras" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingCase(null)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={savingEdit}>
              {savingEdit ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
