"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import {
  upsertLegislativeItem,
  toggleLegislativePortalVisibility,
  deleteLegislativeItem,
  listDocumentChecklistsAction,
  listDocumentVersionsAction,
  toggleDocumentChecklistItemAction,
  type DbLegislativeType,
} from "../../lib/actions/cabinet-management";
import {
  DOCUMENT_FAMILY_LABELS,
  DOCUMENT_MATRIX,
  QUORUM_LABELS,
  getDocumentMatrixSpec,
} from "../../lib/legislative/document-matrix";
import {
  getSignedDocumentUrl,
  uploadChamberDocument,
  type PrivateDocumentBucket,
} from "../../lib/supabase/storage";
import { openOfficialDocumentPrintView } from "../../lib/legislative/export";
import { safeHttpUrl } from "../../lib/security/sanitize";
import type { DocumentChecklistItem, DocumentFamily } from "@gabinete360/types";
import {
  Card,
  CardContent,
  Badge,
  FilterChip,
  Button,
  ResponsiveTable,
  Modal,
  Input,
  Textarea,
  Select,
  SkeletonLoader,
} from "@gabinete360/ui";
import {
  FileSpreadsheet,
  Plus,
  Search,
  Globe,
  Star,
  ExternalLink,
  PenTool,
  Edit2,
  History,
  Trash2,
  Printer,
  CheckSquare,
  Paperclip,
} from "lucide-react";

const FULL_LEGISLATIVE_STATUS_OPTIONS = [
  { value: "draft", label: "Rascunho Interno" },
  { value: "in_review", label: "Em Revisão Técnica" },
  { value: "protocol_submitted", label: "Protocolado" },
  { value: "in_commission", label: "Nas Comissões" },
  { value: "floor_vote", label: "Em Plenário" },
  { value: "approved", label: "Aprovado" },
  { value: "rejected", label: "Rejeitado" },
  { value: "sanctioned", label: "Sancionado / Lei" },
  { value: "vetoed", label: "Vetado" },
  { value: "promulgated", label: "Promulgado" },
  { value: "archived", label: "Arquivado" },
];

interface LegislativeRow {
  id: string;
  type: DbLegislativeType;
  document_family?: DocumentFamily;
  quorum_rule?: string | null;
  turns_required?: number;
  number: string;
  year: number;
  title: string;
  summary: string;
  content?: string | null;
  status: string;
  protocol_date?: string | null;
  official_source_url?: string | null;
  authorship?: string | null;
  is_public?: boolean;
  is_featured?: boolean;
  created_at: string;
}

export default function LegislativoPage() {
  const router = useRouter();
  const { organization, parliamentaryProfile, profile, role, isLeadership, canManageChamber } = useOrganization();
  const isLeader = isLeadership || canManageChamber || role === "legislative_clerk";
  const [items, setItems] = useState<LegislativeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterFamily, setFilterFamily] = useState<"all" | DocumentFamily>("all");
  const [filterKind, setFilterKind] = useState("all");
  const [search, setSearch] = useState("");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [checklistTarget, setChecklistTarget] = useState<LegislativeRow | null>(null);
  const [checklists, setChecklists] = useState<DocumentChecklistItem[]>([]);
  const [loadingChecklists, setLoadingChecklists] = useState(false);
  const [uploadingChecklistId, setUploadingChecklistId] = useState<string | null>(null);
  const [signTarget, setSignTarget] = useState<LegislativeRow | null>(null);
  const [signLevel, setSignLevel] = useState<"simple" | "advanced_native">("advanced_native");
  const [signContent, setSignContent] = useState("");
  const [signSubmitting, setSignSubmitting] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  // Edit Form
  const [editingItem, setEditingItem] = useState<LegislativeRow | null>(null);
  const [editNumber, setEditNumber] = useState("");
  const [editType, setEditType] = useState<DbLegislativeType>("bill_project");
  const [editTitle, setEditTitle] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editStatus, setEditStatus] = useState("protocol_submitted");
  const [editOfficialUrl, setEditOfficialUrl] = useState("");
  const [editIsPublic, setEditIsPublic] = useState(true);
  const [editIsFeatured, setEditIsFeatured] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [newContent, setNewContent] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LegislativeRow | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [versionsTarget, setVersionsTarget] = useState<LegislativeRow | null>(null);
  const [versionsList, setVersionsList] = useState<
    Array<{ id: string; version_number: number; title?: string | null; change_summary?: string | null; content: string; created_at: string }>
  >([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form
  const [numberCode, setNumberCode] = useState("");
  const [type, setType] = useState<DbLegislativeType>("bill_ordinary");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [status, setStatus] = useState("protocol_submitted");
  const [officialSourceUrl, setOfficialSourceUrl] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);

  const openChecklistModal = async (item: LegislativeRow) => {
    if (!organization?.id) return;
    setChecklistTarget(item);
    setLoadingChecklists(true);
    try {
      const res = await listDocumentChecklistsAction(organization.id, item.id);
      if (res.success) {
        setChecklists((res.data ?? []) as DocumentChecklistItem[]);
      } else {
        setChecklists([]);
      }
    } finally {
      setLoadingChecklists(false);
    }
  };

  const handleToggleChecklist = async (chk: DocumentChecklistItem) => {
    if (!organization?.id) return;
    const nextVal = !chk.is_satisfied;
    setChecklists((prev) =>
      prev.map((row) => (row.id === chk.id ? { ...row, is_satisfied: nextVal } : row))
    );
    const res = await toggleDocumentChecklistItemAction(organization.id, chk.id, nextVal);
    if (!res.success && checklistTarget) {
      await openChecklistModal(checklistTarget);
    }
  };

  const handleUploadChecklistAttachment = async (chk: DocumentChecklistItem, file: File) => {
    if (!organization?.id || !file) return;
    setUploadingChecklistId(chk.id);
    try {
      const up = await uploadChamberDocument(file, organization.id, {
        bucket: "chamber-documents",
        folder: "anexos-regimentais",
      });
      if (!up.success || !up.path) {
        setActionError(up.error || "Falha ao enviar anexo ao Storage privado.");
        return;
      }
      await toggleDocumentChecklistItemAction(organization.id, chk.id, true, {
        attachmentBucket: up.bucket,
        attachmentPath: up.path,
      });
      if (checklistTarget) {
        await openChecklistModal(checklistTarget);
      }
    } finally {
      setUploadingChecklistId(null);
    }
  };

  const loadItems = useCallback(async () => {
    if (!organization?.id) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      let query = supabase
        .from("legislative_items")
        .select("*")
        .is("deleted_at", null);

      if (organization.kind === "chamber") {
        query = query.or(`organization_id.eq.${organization.id},chamber_organization_id.eq.${organization.id}`);
      } else {
        query = query.eq("organization_id", organization.id);
      }

      const { data, error } = await query
        .order("year", { ascending: false })
        .order("created_at", { ascending: false });

      if (!error && data) {
        setItems(data as LegislativeRow[]);
      }
    } finally {
      setLoading(false);
    }
  }, [organization?.id]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  const filteredItems = items.filter((it) => {
    const q = search.toLowerCase();
    const spec = getDocumentMatrixSpec(it.type);
    const itemFamily = it.document_family || spec.family;
    const matchSearch =
      !q ||
      it.number.toLowerCase().includes(q) ||
      it.title.toLowerCase().includes(q) ||
      spec.label.toLowerCase().includes(q) ||
      (it.summary || "").toLowerCase().includes(q);
    const matchFamily = filterFamily === "all" || itemFamily === filterFamily;
    const matchKind =
      filterKind === "all" ||
      it.type === filterKind ||
      (filterKind === "bill_group" &&
        ["bill_project", "bill_ordinary", "bill_complementary", "pelom", "amendment_law"].includes(it.type));
    return matchSearch && matchFamily && matchKind;
  });

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !numberCode.trim() || !organization?.id) return;
    setSaving(true);
    setFormError(null);

    try {
      const authorLabel =
        parliamentaryProfile?.full_name ||
        parliamentaryProfile?.legislator_name ||
        profile?.display_name ||
        organization.name;

      const res = await upsertLegislativeItem(organization.id, {
        type,
        number: numberCode,
        title,
        summary: summary || title,
        content: newContent.trim() || undefined,
        status,
        official_source_url: officialSourceUrl || null,
        authorship: authorLabel,
        is_public: isPublic,
        is_featured: isFeatured,
      });

      if (!res.success) {
        setFormError(res.error || "Não foi possível salvar a propositura.");
        return;
      }

      setIsNewModalOpen(false);
      setNumberCode("");
      setTitle("");
      setSummary("");
      setNewContent("");
      setOfficialSourceUrl("");
      setIsPublic(true);
      setIsFeatured(false);
      await loadItems();
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublic = async (item: LegislativeRow) => {
    if (!organization?.id) return;
    setActionError(null);
    const nextPublic = !item.is_public;
    const prevItems = items;
    setItems((prev) =>
      prev.map((row) => (row.id === item.id ? { ...row, is_public: nextPublic } : row))
    );
    const res = await toggleLegislativePortalVisibility(
      organization.id,
      item.id,
      nextPublic,
      nextPublic ? item.is_featured : false
    );
    if (!res.success) {
      setItems(prevItems);
      setActionError(res.error || "Não foi possível alterar a visibilidade pública.");
    }
  };

  const handleToggleFeatured = async (item: LegislativeRow) => {
    if (!organization?.id) return;
    setActionError(null);
    const nextFeatured = !item.is_featured;
    const nextPublic = nextFeatured ? true : Boolean(item.is_public);
    const prevItems = items;
    setItems((prev) =>
      prev.map((row) =>
        row.id === item.id
          ? { ...row, is_featured: nextFeatured, is_public: nextPublic }
          : row
      )
    );
    const res = await toggleLegislativePortalVisibility(
      organization.id,
      item.id,
      nextPublic,
      nextFeatured
    );
    if (!res.success) {
      setItems(prevItems);
      setActionError(res.error || "Não foi possível atualizar o destaque da propositura.");
    }
  };

  const openEditItem = (item: LegislativeRow) => {
    setEditError(null);
    setEditingItem(item);
    setEditNumber(item.number);
    setEditType(item.type);
    setEditTitle(item.title);
    setEditSummary(item.summary || "");
    setEditContent(item.content || "");
    setEditStatus(item.status || "protocol_submitted");
    setEditOfficialUrl(item.official_source_url || "");
    setEditIsPublic(Boolean(item.is_public));
    setEditIsFeatured(Boolean(item.is_featured));
  };

  const handleSaveEditItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !organization?.id) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await upsertLegislativeItem(organization.id, {
        id: editingItem.id,
        type: editType,
        number: editNumber,
        year: editingItem.year,
        title: editTitle,
        summary: editSummary || editTitle,
        content: editContent,
        status: editStatus,
        official_source_url: editOfficialUrl || null,
        authorship: editingItem.authorship || defaultAuthor,
        is_public: editIsPublic,
        is_featured: editIsFeatured,
      });
      if (!res.success) {
        setEditError(res.error || "Não foi possível salvar a propositura.");
        return;
      }
      setEditingItem(null);
      await loadItems();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !isLeader || !deleteTarget) return;
    setDeletingId(deleteTarget.id);
    setActionError(null);
    try {
      const res = await deleteLegislativeItem(organization.id, deleteTarget.id, deleteReason);
      if (!res.success) {
        setActionError(res.error || "Não foi possível remover a propositura.");
        return;
      }
      setItems((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      setDeleteTarget(null);
      setDeleteReason("");
    } finally {
      setDeletingId(null);
    }
  };

  const openVersionsModal = async (item: LegislativeRow) => {
    if (!organization?.id) return;
    setVersionsTarget(item);
    setVersionsList([]);
    setLoadingVersions(true);
    try {
      const res = await listDocumentVersionsAction(organization.id, item.id);
      if (res.success && res.versions) {
        setVersionsList(res.versions as typeof versionsList);
      }
    } finally {
      setLoadingVersions(false);
    }
  };

  const handlePrintItem = (item: LegislativeRow) => {
    const spec = getDocumentMatrixSpec(item.type);
    openOfficialDocumentPrintView({
      title: item.title,
      number: item.number,
      kindLabel: spec.label,
      content: item.content?.trim() || item.summary || item.title,
      legislatorName: item.authorship || defaultAuthor,
      institutionName: parliamentaryProfile?.chamber_name || organization?.name || "Câmara Municipal",
      logoUrl: parliamentaryProfile?.avatar_url || null,
    });
  };

  const getKindBadge = (itemType: DbLegislativeType) => {
    const spec = getDocumentMatrixSpec(itemType);
    const variant =
      spec.family === "propositura"
        ? spec.quorum === "dois_tercos"
          ? "red"
          : spec.quorum === "maioria_absoluta"
            ? "blue"
            : "green"
        : spec.family === "despacho_comissao"
          ? "amber"
          : spec.family === "ato_administrativo"
            ? "neutral"
            : "blue";
    return (
      <div className="space-y-0.5">
        <Badge variant={variant}>{spec.shortTag} · {spec.label}</Badge>
        <div className="text-[10px] text-muted">
          {spec.turns} turno(s) · {QUORUM_LABELS[spec.quorum]}
        </div>
      </div>
    );
  };

  const getStatusBadge = (st: string) => {
    switch (st) {
      case "sanctioned":
      case "promulgated":
        return <Badge variant="green">Sancionado / Lei</Badge>;
      case "approved":
        return <Badge variant="green">Aprovado</Badge>;
      case "ready_to_sign":
        return <Badge variant="amber">Aguardando Assinatura</Badge>;
      case "signed":
        return <Badge variant="green">Assinado</Badge>;
      case "in_commission":
        return <Badge variant="blue">Nas Comissões</Badge>;
      case "protocol_submitted":
      case "protocol_confirmed":
        return <Badge variant="blue">Protocolado</Badge>;
      case "floor_vote":
      case "protocol_pending":
        return <Badge variant="amber">Em Tramitação</Badge>;
      case "draft":
        return <Badge variant="neutral">Rascunho</Badge>;
      default:
        return <Badge variant="neutral">{st}</Badge>;
    }
  };

  const defaultAuthor =
    parliamentaryProfile?.legislator_name || profile?.display_name || "Titular do Mandato";

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atuação Legislativa", current: true },
      ]}
      topbarActions={
        <div className="flex items-center gap-2">
          <Link href="/legislativo/importar-pdf">
            <Button variant="outline" size="sm">
              Importar PDF (IA)
            </Button>
          </Link>
          <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Nova Propositura
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/60 border border-green/30 rounded-xl p-3.5 text-xs text-ink flex flex-col gap-3 min-w-0">
          <div className="flex items-start gap-2 min-w-0">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-tag-greenText mt-0.5" />
            <span className="min-w-0">
              <strong>Produção Legislativa do Mandato</strong> — Proposituras marcadas como{" "}
              <strong className="text-tag-greenText">Públicas</strong> (e não rascunho) são exibidas automaticamente no Portal da Transparência.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
            <Link
              href="/legislativo/importar-pdf"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-green/40 bg-mint/40 hover:bg-mint/70 font-semibold text-tag-greenText whitespace-nowrap"
            >
              Importar PDF (IA)
            </Link>
            <Link
              href="/legislativo/vereadores"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-green/40 bg-card hover:bg-mint/40 font-semibold text-green whitespace-nowrap"
            >
              Vereadores & Mesa
            </Link>
            <Link
              href="/legislativo/plenario"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-green/40 bg-card hover:bg-mint/40 font-semibold text-green whitespace-nowrap"
            >
              Plenário & Telões
            </Link>
            <Link
              href="/legislativo/livros"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-green/40 bg-card hover:bg-mint/40 font-semibold text-green whitespace-nowrap"
            >
              Livros & Autógrafos
            </Link>
            <Link
              href="/normas"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-blue/30 bg-card hover:bg-blue/10 font-semibold text-blue whitespace-nowrap"
            >
              LOM & Regimento
            </Link>
            <Link
              href="/legislativo/destinatarios"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Destinatários
            </Link>
            <Link
              href="/legislativo/protocolos"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Protocolos
            </Link>
            <Link
              href="/legislativo/emendas"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Emendas Impositivas
            </Link>
            <Link
              href="/legislativo/prazos"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Prazos LOM/RI
            </Link>
            <Link
              href="/legislativo/modelos"
              className="inline-flex items-center min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-lg border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Modelos LOM/RI
            </Link>
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between gap-2">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        {/* Filtros e Busca */}
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
              <input
                type="text"
                placeholder="Buscar por número (007/2025), ementa ou assunto..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-surface text-ink placeholder:text-muted/65 focus:outline-none focus:ring-1 focus:ring-green"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line text-xs">
              <FilterChip
                label={`Todas (${items.length})`}
                active={filterFamily === "all" && filterKind === "all"}
                onClick={() => {
                  setFilterFamily("all");
                  setFilterKind("all");
                }}
              />
              {(Object.keys(DOCUMENT_FAMILY_LABELS) as DocumentFamily[]).map((fam) => (
                <FilterChip
                  key={fam}
                  label={DOCUMENT_FAMILY_LABELS[fam]}
                  active={filterFamily === fam}
                  onClick={() => {
                    setFilterFamily(fam);
                    setFilterKind("all");
                  }}
                />
              ))}
              <FilterChip
                label="PL / PLC / PELOM"
                active={filterKind === "bill_group"}
                onClick={() => {
                  setFilterFamily("all");
                  setFilterKind(filterKind === "bill_group" ? "all" : "bill_group");
                }}
              />
              <FilterChip
                label="Requerimentos"
                active={filterKind === "requirement"}
                onClick={() => {
                  setFilterFamily("all");
                  setFilterKind(filterKind === "requirement" ? "all" : "requirement");
                }}
              />
            </div>
          </CardContent>
        </Card>

        {/* Tabela de Proposituras */}
        <Card>
          <div className="p-3 md:p-0">
            {loading ? (
              <div className="p-6 space-y-3">
                <SkeletonLoader variant="table-row" count={5} />
              </div>
            ) : (
              <ResponsiveTable
                data={filteredItems}
                keyExtractor={(item) => item.id}
                emptyMessage="Nenhuma propositura encontrada para este gabinete."
                columns={[
                  {
                    key: "id_number",
                    header: "Identificação",
                    mobileRole: "title",
                    cell: (item) => (
                      <div>
                        <div className="font-mono font-bold text-ink text-sm">{item.number}</div>
                        <div className="text-[10px] text-muted">
                          {item.authorship || defaultAuthor}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: "type",
                    header: "Tipo",
                    mobileRole: "badge",
                    cell: (item) => getKindBadge(item.type),
                  },
                  {
                    key: "title",
                    header: "Ementa / Título",
                    mobileRole: "subtitle",
                    cell: (item) => (
                      <div className="min-w-0">
                        <div className="font-semibold text-ink text-xs flex items-center gap-1.5 flex-wrap">
                          <span>{item.title}</span>
                          {safeHttpUrl(item.official_source_url) && (
                            <a
                              href={safeHttpUrl(item.official_source_url)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-green hover:opacity-80"
                              title="Abrir fonte oficial"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <div className="text-[11px] text-muted line-clamp-2 md:line-clamp-1">{item.summary}</div>
                      </div>
                    ),
                  },
                  {
                    key: "status",
                    header: "Situação",
                    mobileLabel: "Situação",
                    cell: (item) => getStatusBadge(item.status),
                  },
                  {
                    key: "portal_actions",
                    header: "Portal Público",
                    mobileRole: "actions",
                    cell: (item) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTogglePublic(item)}
                          className={`inline-flex min-h-[40px] md:min-h-0 items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                            item.is_public
                              ? "bg-tag-greenBg border-green/30 text-tag-greenText"
                              : "bg-paper border-line text-muted hover:text-ink"
                          }`}
                          title="Alternar exibição no Portal Público"
                        >
                          <Globe className="h-3 w-3 shrink-0" />
                          {item.is_public ? "Público" : "Interno"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleFeatured(item)}
                          className={`inline-flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 items-center justify-center p-1.5 md:p-1 rounded border transition-colors shrink-0 ${
                            item.is_featured
                              ? "bg-tag-amberBg border-gold/30 text-tag-amberText"
                              : "bg-paper border-line text-muted hover:text-ink"
                          }`}
                          title="Destacar na capa do Portal Público"
                        >
                          <Star className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openChecklistModal(item)}
                          className="inline-flex min-h-[40px] md:min-h-0 items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold border border-line bg-paper text-ink hover:bg-card transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          title="Checklist regimental e anexos privados"
                        >
                          <CheckSquare className="h-3 w-3 text-blue shrink-0" />
                          Anexos
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSignTarget(item);
                            setSignLevel("advanced_native");
                            setSignContent(
                              item.content?.trim() || `${item.title}\n\n${item.summary}`
                            );
                            setSignError(null);
                          }}
                          className="inline-flex min-h-[40px] md:min-h-0 items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold border border-green/30 bg-card text-green hover:bg-mint/40 transition-colors whitespace-nowrap shrink-0"
                          title="Enviar para Assinatura 360°"
                        >
                          <PenTool className="h-3 w-3 shrink-0" />
                          Assinar 360°
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintItem(item)}
                          className="inline-flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 items-center justify-center p-1.5 md:p-1 rounded border border-line bg-paper text-muted hover:text-ink shrink-0 cursor-pointer"
                          title="Imprimir / Salvar PDF oficial"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void openVersionsModal(item)}
                          className="inline-flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 items-center justify-center p-1.5 md:p-1 rounded border border-line bg-paper text-muted hover:text-ink shrink-0 cursor-pointer"
                          title="Histórico de Versões"
                        >
                          <History className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditItem(item)}
                          className="inline-flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 items-center justify-center p-1.5 md:p-1 rounded border border-line bg-paper text-muted hover:text-green shrink-0 cursor-pointer"
                          title="Editar propositura"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        {isLeader && (
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => {
                              setDeleteTarget(item);
                              setDeleteReason("");
                            }}
                            className="inline-flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 items-center justify-center p-1.5 md:p-1 rounded border border-line bg-paper text-muted hover:text-red-700 shrink-0 cursor-pointer"
                            title="Remover para Lixeira/Histórico"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </div>
        </Card>
      </div>

      {/* Modal Nova Propositura */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Protocolar Nova Propositura Legislativa"
      >
        <form onSubmit={handleCreateItem} className="space-y-4 text-xs">
          {formError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{formError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Número / Código *</label>
              <Input
                value={numberCode}
                onChange={(e) => setNumberCode(e.target.value)}
                placeholder="Ex.: 034/2026"
                required
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Tipo de Documento / Matéria (Matriz LOM & RI) *</label>
              <Select
                value={type}
                onChange={(e) => setType(e.target.value as DbLegislativeType)}
                options={DOCUMENT_MATRIX.map((spec) => ({
                  value: spec.type,
                  label: `[${spec.shortTag}] ${spec.label}`,
                }))}
              />
            </div>
          </div>

          {(() => {
            const spec = getDocumentMatrixSpec(type);
            return (
              <div className="rounded-lg border border-green/25 bg-mint/20 p-2.5 space-y-1 text-[11px]">
                <div className="font-semibold text-ink">
                  {spec.familyLabel} · {spec.turns} turno(s) · Quórum: {spec.quorumLabel} · Comissão: {spec.commissionDeadlineDays}d
                </div>
                <div className="text-muted">Base: {spec.legalBasis}</div>
                {spec.defaultChecklists.length > 0 && (
                  <div className="text-tag-greenText font-medium">
                    Checklist automático ao salvar: {spec.defaultChecklists.map((c) => c.label).join(" | ")}
                  </div>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Situação na Casa *</label>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={FULL_LEGISLATIVE_STATUS_OPTIONS}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">URL Oficial (SAPL)</label>
              <Input
                value={officialSourceUrl}
                onChange={(e) => setOfficialSourceUrl(e.target.value)}
                placeholder="https://sapl..."
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Título da Propositura *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Pavimentação e recuperação de estrada rural"
              required
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Ementa / Resumo da Justificativa *</label>
            <Textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Síntese da matéria para publicação no portal da transparência..."
              rows={3}
              required
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Texto Integral / Minuta da Propositura</label>
            <Textarea
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Artigos, exposição de motivos e justificativa para impressão/assinatura..."
              rows={4}
            />
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="accent-[#176B52]"
              />
              <span>Publicar no Portal da Transparência</span>
            </label>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={isFeatured}
                onChange={(e) => setIsFeatured(e.target.checked)}
                className="accent-[#176B52]"
              />
              <span>Destacar na página inicial do Portal</span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Propositura"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Iniciar Assinatura 360° */}
      <Modal
        isOpen={Boolean(signTarget)}
        onClose={() => setSignTarget(null)}
        title="Assinatura 360° — Gerar Envelope"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!signTarget || !organization?.id) return;
            setSignSubmitting(true);
            setSignError(null);
            try {
              const res = await fetch("/api/signature/request", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  organizationId: organization.id,
                  documentId: signTarget.id,
                  content: signContent,
                  requestedLevel: signLevel,
                  signingMode: "single",
                }),
              });
              const json = await res.json();
              if (!res.ok || !json?.signingUrl) {
                setSignError(json?.error || "Falha ao criar solicitação de assinatura.");
                return;
              }
              setSignTarget(null);
              router.push(json.signingUrl);
            } catch {
              setSignError("Erro de comunicação ao gerar envelope de assinatura.");
            } finally {
              setSignSubmitting(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {signError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{signError}</div>
          )}
          <div className="rounded-md border border-line bg-paper p-2.5">
            <div className="font-mono font-bold text-ink">{signTarget?.number}</div>
            <div className="text-muted line-clamp-2">{signTarget?.title}</div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Modalidade de Assinatura *</label>
            <Select
              value={signLevel}
              onChange={(e) => setSignLevel(e.target.value as "simple" | "advanced_native")}
              options={[
                {
                  value: "advanced_native",
                  label: "Assinatura Eletrônica Avançada Nativa (Lei 14.063/2020)",
                },
                {
                  value: "simple",
                  label: "Assinatura Eletrônica Simples",
                },
              ]}
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Texto Congelado para Assinatura (SHA-256) *</label>
            <Textarea
              value={signContent}
              onChange={(e) => setSignContent(e.target.value)}
              rows={6}
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setSignTarget(null)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={signSubmitting || signContent.trim().length < 10}>
              {signSubmitting ? "Congelando Versão..." : "Abrir Tela de Assinatura"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Propositura */}
      <Modal
        isOpen={!!editingItem}
        onClose={() => setEditingItem(null)}
        title={`Editar Propositura ${editingItem?.number ?? ""}`}
      >
        <form onSubmit={handleSaveEditItem} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{editError}</div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Número / Código *</label>
              <Input value={editNumber} onChange={(e) => setEditNumber(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Tipo *</label>
              <Select
                value={editType}
                onChange={(e) => setEditType(e.target.value as DbLegislativeType)}
                options={DOCUMENT_MATRIX.map((spec) => ({
                  value: spec.type,
                  label: `[${spec.shortTag}] ${spec.label}`,
                }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Situação na Casa *</label>
              <Select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value)}
                options={FULL_LEGISLATIVE_STATUS_OPTIONS}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">URL Oficial (SAPL)</label>
              <Input value={editOfficialUrl} onChange={(e) => setEditOfficialUrl(e.target.value)} placeholder="https://sapl..." />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Título *</label>
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold block mb-1">Ementa *</label>
            <Textarea rows={2} value={editSummary} onChange={(e) => setEditSummary(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold block mb-1">Texto Integral / Minuta</label>
            <Textarea rows={4} value={editContent} onChange={(e) => setEditContent(e.target.value)} placeholder="Texto completo da propositura para impressão ou assinatura..." />
          </div>
          {isLeader && (
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={editIsPublic}
                  onChange={(e) => setEditIsPublic(e.target.checked)}
                  className="accent-[#176B52]"
                />
                <span>Publicar no Portal da Transparência</span>
              </label>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={editIsFeatured}
                  onChange={(e) => setEditIsFeatured(e.target.checked)}
                  className="accent-[#176B52]"
                />
                <span>Destacar no Portal</span>
              </label>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingItem(null)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={savingEdit}>
              {savingEdit ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Confirmar Arquivamento/Exclusão de Propositura */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={`Remover Propositura — ${deleteTarget?.number ?? ""}`}
        description="A propositura será movida para o Arquivo/Lixeira legislativa e poderá ser restaurada em Histórico & Memória."
      >
        <form onSubmit={handleConfirmDeleteItem} className="space-y-3 text-xs">
          <Input
            label="Motivo / Despacho de arquivamento (opcional)"
            placeholder="Ex.: Substituída por novo projeto ou retirada pelo autor"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setDeleteTarget(null)}>
              Voltar
            </Button>
            <Button variant="danger" type="submit" disabled={Boolean(deletingId)}>
              Mover para Lixeira
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Histórico de Versões Imutável */}
      <Modal
        isOpen={!!versionsTarget}
        onClose={() => setVersionsTarget(null)}
        title={`Histórico de Versões — ${versionsTarget?.number ?? ""}`}
        description="Registro cronológico imutável de minutas e alterações gravadas."
      >
        <div className="space-y-3 text-xs max-h-[420px] overflow-y-auto">
          {loadingVersions ? (
            <p className="text-muted py-4 text-center">Carregando histórico de versões...</p>
          ) : versionsList.length === 0 ? (
            <p className="text-muted py-4 text-center">
              Nenhuma versão revisionada gravada ainda para esta propositura.
            </p>
          ) : (
            versionsList.map((v) => (
              <div key={v.id} className="rounded-lg border border-line bg-surface-muted/30 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="neutral">Versão #{v.version_number}</Badge>
                  <span className="text-[10px] text-muted">
                    {new Date(v.created_at).toLocaleString("pt-BR")}
                  </span>
                </div>
                {v.title && <div className="font-bold text-ink">{v.title}</div>}
                {v.change_summary && <div className="text-[11px] text-[#176B52]">{v.change_summary}</div>}
                <p className="text-muted whitespace-pre-wrap line-clamp-4">{v.content}</p>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Modal Checklist Regimental e Anexos Privados */}
      <Modal
        isOpen={Boolean(checklistTarget)}
        onClose={() => setChecklistTarget(null)}
        title={`Checklist & Anexos — ${checklistTarget?.number ?? ""}`}
        description={
          checklistTarget
            ? `${getDocumentMatrixSpec(checklistTarget.type).label} · ${getDocumentMatrixSpec(checklistTarget.type).legalBasis}`
            : undefined
        }
      >
        <div className="space-y-3 text-xs">
          {loadingChecklists ? (
            <SkeletonLoader variant="table-row" count={3} />
          ) : checklists.length === 0 ? (
            <div className="p-4 rounded-lg border border-line bg-paper text-muted text-center">
              Este documento ainda não possui requisitos cadastrados no checklist. Salve ou edite o documento pela Matriz LOM/RI para gerar os requisitos automaticamente.
            </div>
          ) : (
            <div className="space-y-2.5">
              {checklists.map((chk) => (
                <div
                  key={chk.id}
                  className="p-3 rounded-lg border border-line bg-paper/40 flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={chk.is_satisfied}
                        onChange={() => handleToggleChecklist(chk)}
                        className="mt-0.5 accent-[#176B52]"
                      />
                      <div>
                        <div className="font-semibold text-ink">
                          {chk.label}{" "}
                          {chk.is_required && (
                            <span className="text-[10px] text-red font-bold">(Obrigatório)</span>
                          )}
                        </div>
                        {chk.legal_basis && (
                          <div className="text-[11px] text-muted">{chk.legal_basis}</div>
                        )}
                      </div>
                    </label>
                    <Badge variant={chk.is_satisfied ? "green" : "amber"}>
                      {chk.is_satisfied ? "Conferido" : "Pendente"}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pl-6 pt-1 border-t border-line/60">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-green font-semibold cursor-pointer hover:underline">
                      <Paperclip className="h-3.5 w-3.5" />
                      <span>
                        {uploadingChecklistId === chk.id
                          ? "Enviando ao bucket privado..."
                          : chk.attachment_path
                            ? "Substituir arquivo anexo"
                            : "Anexar PDF/Documento (Storage Privado)"}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,image/*,.docx,.txt"
                        className="hidden"
                        disabled={uploadingChecklistId === chk.id}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadChecklistAttachment(chk, f);
                        }}
                      />
                    </label>

                    {chk.attachment_path && chk.attachment_bucket && (
                      <button
                        type="button"
                        onClick={async () => {
                          const signed = await getSignedDocumentUrl(
                            chk.attachment_bucket as PrivateDocumentBucket,
                            chk.attachment_path!
                          );
                          if (signed.success && signed.signedUrl) {
                            window.open(signed.signedUrl, "_blank", "noopener,noreferrer");
                          } else {
                            setActionError(signed.error || "Não foi possível abrir o anexo.");
                          }
                        }}
                        className="text-[11px] text-blue font-semibold hover:underline cursor-pointer"
                      >
                        Abrir Anexo (Link Assinado)
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </ClientShell>
  );
}
