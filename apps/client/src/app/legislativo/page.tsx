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
  type DbLegislativeType,
} from "../../lib/actions/cabinet-management";
import { openOfficialDocumentPrintView } from "../../lib/legislative/export";
import { safeHttpUrl } from "../../lib/security/sanitize";
import {
  Card,
  CardContent,
  Badge,
  FilterChip,
  Button,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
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
  Trash2,
  Printer,
} from "lucide-react";

interface LegislativeRow {
  id: string;
  type: DbLegislativeType;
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
  const { organization, parliamentaryProfile, profile, role } = useOrganization();
  const isLeader =
    role === "parliamentarian" || role === "chief_of_staff" || role === "owner" || role === "admin";
  const [items, setItems] = useState<LegislativeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKind, setFilterKind] = useState("all");
  const [search, setSearch] = useState("");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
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
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form
  const [numberCode, setNumberCode] = useState("");
  const [type, setType] = useState<DbLegislativeType>("bill_project");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [status, setStatus] = useState("protocol_submitted");
  const [officialSourceUrl, setOfficialSourceUrl] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);

  const loadItems = useCallback(async () => {
    if (!organization?.id) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("legislative_items")
        .select("*")
        .eq("organization_id", organization.id)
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
    const matchSearch =
      !q ||
      it.number.toLowerCase().includes(q) ||
      it.title.toLowerCase().includes(q) ||
      (it.summary || "").toLowerCase().includes(q);
    const matchKind = filterKind === "all" || it.type === filterKind;
    return matchSearch && matchKind;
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

  const handleDeleteItem = async (item: LegislativeRow) => {
    if (!organization?.id || !isLeader) return;
    if (!confirm(`Excluir permanentemente a propositura ${item.number} (${item.title})?`)) return;
    setDeletingId(item.id);
    setActionError(null);
    try {
      const res = await deleteLegislativeItem(organization.id, item.id);
      if (!res.success) {
        setActionError(res.error || "Não foi possível remover a propositura.");
        return;
      }
      setItems((prev) => prev.filter((row) => row.id !== item.id));
    } finally {
      setDeletingId(null);
    }
  };

  const handlePrintItem = (item: LegislativeRow) => {
    const kindLabels: Record<string, string> = {
      bill_project: "Projeto de Lei",
      decree: "Decreto Legislativo",
      resolution: "Projeto de Resolução",
      requirement: "Requerimento",
      indication: "Indicação",
      motion: "Moção",
      amendment: "Emenda",
    };
    openOfficialDocumentPrintView({
      title: item.title,
      number: item.number,
      kindLabel: kindLabels[item.type] || "Propositura Legislativa",
      content: item.content?.trim() || item.summary || item.title,
      legislatorName: item.authorship || defaultAuthor,
      institutionName: parliamentaryProfile?.chamber_name || organization?.name || "Câmara Municipal",
      logoUrl: parliamentaryProfile?.avatar_url || null,
    });
  };

  const getKindBadge = (itemType: DbLegislativeType) => {
    switch (itemType) {
      case "bill_project":
        return <Badge variant="green">Projeto de Lei</Badge>;
      case "decree":
        return <Badge variant="green">Decreto Legislativo</Badge>;
      case "resolution":
        return <Badge variant="blue">Resolução</Badge>;
      case "requirement":
        return <Badge variant="blue">Requerimento</Badge>;
      case "indication":
        return <Badge variant="amber">Indicação</Badge>;
      case "motion":
        return <Badge variant="neutral">Moção</Badge>;
      case "amendment":
        return <Badge variant="red">Emenda</Badge>;
      default:
        return <Badge variant="neutral">{itemType}</Badge>;
    }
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
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Nova Propositura
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/60 border border-green/30 rounded-lg p-3 text-xs text-ink flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-tag-greenText" />
            <span>
              <strong>Produção Legislativa do Mandato</strong> — Proposituras marcadas como{" "}
              <strong className="text-tag-greenText">Públicas</strong> (e não rascunho) são exibidas automaticamente no Portal da Transparência.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Link
              href="/legislativo/destinatarios"
              className="px-2.5 py-1 rounded border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Destinatários
            </Link>
            <Link
              href="/legislativo/protocolos"
              className="px-2.5 py-1 rounded border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Protocolos
            </Link>
            <Link
              href="/legislativo/emendas"
              className="px-2.5 py-1 rounded border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Emendas Impositivas
            </Link>
            <Link
              href="/legislativo/prazos"
              className="px-2.5 py-1 rounded border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Prazos LOM/RI
            </Link>
            <Link
              href="/legislativo/januaria"
              className="px-2.5 py-1 rounded border border-line bg-card hover:bg-paper font-semibold text-ink whitespace-nowrap"
            >
              Modelos Januária-MG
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
                active={filterKind === "all"}
                onClick={() => setFilterKind("all")}
              />
              <FilterChip
                label="Projetos / PDL"
                active={filterKind === "bill_project"}
                onClick={() => setFilterKind("bill_project")}
              />
              <FilterChip
                label="Requerimentos"
                active={filterKind === "requirement"}
                onClick={() => setFilterKind("requirement")}
              />
              <FilterChip
                label="Indicações"
                active={filterKind === "indication"}
                onClick={() => setFilterKind("indication")}
              />
              <FilterChip
                label="Moções"
                active={filterKind === "motion"}
                onClick={() => setFilterKind("motion")}
              />
            </div>
          </CardContent>
        </Card>

        {/* Tabela de Proposituras */}
        <Card>
          <div className="overflow-x-auto">
            {loading ? (
              <div className="p-6 space-y-3">
                <SkeletonLoader variant="table-row" count={5} />
              </div>
            ) : (
              <Table>
                <Thead>
                  <Tr>
                    <Th>Identificação</Th>
                    <Th>Tipo</Th>
                    <Th>Ementa / Título</Th>
                    <Th>Situação</Th>
                    <Th>Portal Público</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {filteredItems.length === 0 ? (
                    <Tr>
                      <Td colSpan={5} className="py-10 text-center text-xs text-muted">
                        Nenhuma propositura encontrada para este gabinete.
                      </Td>
                    </Tr>
                  ) : (
                    filteredItems.map((item) => (
                      <Tr key={item.id}>
                        <Td>
                          <div className="font-mono font-bold text-ink text-sm">{item.number}</div>
                          <div className="text-[10px] text-muted">
                            {item.authorship || defaultAuthor}
                          </div>
                        </Td>
                        <Td>{getKindBadge(item.type)}</Td>
                        <Td>
                          <div className="font-semibold text-ink text-xs flex items-center gap-1.5">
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
                          <div className="text-[11px] text-muted line-clamp-1">{item.summary}</div>
                        </Td>
                        <Td>{getStatusBadge(item.status)}</Td>
                        <Td>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleTogglePublic(item)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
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
                              className={`p-1 rounded border transition-colors shrink-0 ${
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
                              onClick={() => {
                                setSignTarget(item);
                                setSignLevel("advanced_native");
                                setSignContent(
                                  item.content?.trim() || `${item.title}\n\n${item.summary}`
                                );
                                setSignError(null);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold border border-green/30 bg-card text-green hover:bg-mint/40 transition-colors whitespace-nowrap shrink-0"
                              title="Enviar para Assinatura 360°"
                            >
                              <PenTool className="h-3 w-3 shrink-0" />
                              Assinar 360°
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintItem(item)}
                              className="p-1 rounded border border-line bg-paper text-muted hover:text-ink shrink-0 cursor-pointer"
                              title="Imprimir / Salvar PDF oficial"
                            >
                              <Printer className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditItem(item)}
                              className="p-1 rounded border border-line bg-paper text-muted hover:text-green shrink-0 cursor-pointer"
                              title="Editar propositura"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            {isLeader && (
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={() => handleDeleteItem(item)}
                                className="p-1 rounded border border-line bg-paper text-muted hover:text-red-700 shrink-0 cursor-pointer"
                                title="Excluir propositura"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </Td>
                      </Tr>
                    ))
                  )}
                </Tbody>
              </Table>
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
          <div className="grid grid-cols-2 gap-3">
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
              <label className="font-semibold block mb-1">Tipo de Matéria *</label>
              <Select
                value={type}
                onChange={(e) => setType(e.target.value as DbLegislativeType)}
                options={[
                  { value: "bill_project", label: "Projeto de Lei (PL)" },
                  { value: "decree", label: "Decreto Legislativo (PDL)" },
                  { value: "resolution", label: "Projeto de Resolução" },
                  { value: "requirement", label: "Requerimento" },
                  { value: "indication", label: "Indicação" },
                  { value: "motion", label: "Moção" },
                  { value: "amendment", label: "Emenda" },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Situação na Casa *</label>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={[
                  { value: "draft", label: "Rascunho Interno" },
                  { value: "protocol_submitted", label: "Protocolado" },
                  { value: "in_commission", label: "Nas Comissões" },
                  { value: "floor_vote", label: "Em Plenário" },
                  { value: "approved", label: "Aprovado" },
                  { value: "sanctioned", label: "Sancionado / Lei" },
                ]}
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
                options={[
                  { value: "bill_project", label: "Projeto de Lei (PL)" },
                  { value: "decree", label: "Decreto Legislativo (PDL)" },
                  { value: "resolution", label: "Projeto de Resolução" },
                  { value: "requirement", label: "Requerimento" },
                  { value: "indication", label: "Indicação" },
                  { value: "motion", label: "Moção" },
                  { value: "amendment", label: "Emenda" },
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Situação na Casa *</label>
              <Select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value)}
                options={[
                  { value: "draft", label: "Rascunho Interno" },
                  { value: "protocol_submitted", label: "Protocolado" },
                  { value: "in_commission", label: "Nas Comissões" },
                  { value: "floor_vote", label: "Em Plenário" },
                  { value: "approved", label: "Aprovado" },
                  { value: "sanctioned", label: "Sancionado / Lei" },
                ]}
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
    </ClientShell>
  );
}
