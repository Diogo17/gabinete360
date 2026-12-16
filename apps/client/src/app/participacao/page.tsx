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
  Plus,
  ThumbsUp,
  Lightbulb,
  FilePlus2,
  Edit2,
  Trash2,
  Search,
  Sparkles,
} from "lucide-react";
import {
  createParticipationProposalAction,
  supportParticipationProposalAction,
  convertParticipationToLegislativeAction,
  updateParticipationStatusAction,
  updateParticipationProposalAction,
  deleteParticipationProposalAction,
  type DbLegislativeType,
} from "../../lib/actions/cabinet-management";

type DbParticipationStatus =
  | "submitted"
  | "in_analysis"
  | "accepted"
  | "converted_to_proposal"
  | "rejected"
  | "archived";

type DbParticipationCategory =
  | "health"
  | "education"
  | "infrastructure"
  | "security"
  | "transport"
  | "culture"
  | "environment"
  | "social"
  | "other";

interface ParticipationRow {
  id: string;
  title: string;
  description: string;
  bodyText: string;
  authorLabel: string;
  regionLabel: string;
  category: DbParticipationCategory;
  status: DbParticipationStatus;
  votes_count: number;
  converted_legislative_id: string | null;
  created_at: string;
}

const STATUS_LABELS: Record<DbParticipationStatus, string> = {
  submitted: "Enviada / Aberta",
  in_analysis: "Em Análise Técnica",
  accepted: "Aprovada para Pauta",
  converted_to_proposal: "Convertida em Minuta",
  rejected: "Arquivada / Inviável",
  archived: "Arquivada",
};

const STATUS_BADGE: Record<DbParticipationStatus, "neutral" | "amber" | "blue" | "green"> = {
  submitted: "neutral",
  in_analysis: "amber",
  accepted: "blue",
  converted_to_proposal: "green",
  rejected: "neutral",
  archived: "neutral",
};

const CATEGORY_LABELS: Record<DbParticipationCategory, string> = {
  health: "Saúde",
  education: "Educação",
  infrastructure: "Infraestrutura",
  security: "Segurança",
  transport: "Transporte",
  culture: "Cultura",
  environment: "Meio Ambiente",
  social: "Assistência Social",
  other: "Outros Temas",
};

function parseProposalDescription(raw: string): {
  authorLabel: string;
  regionLabel: string;
  bodyText: string;
} {
  const match = raw.match(/^\[([^\]]+)\]\n([\s\S]*)$/);
  if (!match) {
    return {
      authorLabel: "Participação Cidadã",
      regionLabel: "Município",
      bodyText: raw,
    };
  }
  const meta = match[1] ?? "";
  const body = match[2] ?? raw;
  const authorMatch = meta.match(/Autor:\s*([^·]+)/);
  const regionMatch = meta.match(/Região:\s*([^·]+)/);
  return {
    authorLabel: authorMatch?.[1]?.trim() || "Participação Cidadã",
    regionLabel: regionMatch?.[1]?.trim() || "Município",
    bodyText: body,
  };
}

function mapProposalRow(row: Record<string, any>): ParticipationRow {
  const rawDesc = typeof row.description === "string" ? row.description : "";
  const parsed = parseProposalDescription(rawDesc);
  const status: DbParticipationStatus =
    row.status === "in_analysis" ||
    row.status === "accepted" ||
    row.status === "converted_to_proposal" ||
    row.status === "rejected" ||
    row.status === "archived"
      ? row.status
      : "submitted";
  const category: DbParticipationCategory =
    row.category in CATEGORY_LABELS
      ? (row.category as DbParticipationCategory)
      : "other";

  return {
    id: String(row.id),
    title: String(row.title || ""),
    description: rawDesc,
    bodyText: parsed.bodyText,
    authorLabel: parsed.authorLabel,
    regionLabel: parsed.regionLabel,
    category,
    status,
    votes_count: typeof row.votes_count === "number" ? row.votes_count : 0,
    converted_legislative_id:
      typeof row.converted_legislative_id === "string" ? row.converted_legislative_id : null,
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

export default function ParticipacaoPage() {
  const { organization, isLeadership: isLeader, isLoading: isOrgLoading } = useOrganization();

  const [proposals, setProposals] = useState<ParticipationRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalProposals, setTotalProposals] = useState(0);
  const PROPOSAL_PAGE_SIZE = 18;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [votedIds, setVotedIds] = useState<Record<string, boolean>>({});
  const [convertTypes, setConvertTypes] = useState<Record<string, DbLegislativeType>>({});
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Edit Form
  const [editingProposal, setEditingProposal] = useState<ParticipationRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState<DbParticipationCategory>("infrastructure");
  const [editDescription, setEditDescription] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Form
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [category, setCategory] = useState<DbParticipationCategory>("infrastructure");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const loadProposals = useCallback(async () => {
    if (isOrgLoading) return;
    if (!organization?.id) {
      setProposals([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const supabase = createClient();
    const from = (page - 1) * PROPOSAL_PAGE_SIZE;
    const to = from + PROPOSAL_PAGE_SIZE - 1;
    const [propRes, votesRes] = await Promise.all([
      supabase
        .from("popular_participation")
        .select("*", { count: "exact" })
        .eq("organization_id", organization.id)
        .order("votes_count", { ascending: false })
        .order("created_at", { ascending: false })
        .range(from, to),
      supabase
        .from("popular_participation_votes")
        .select("proposal_id")
        .eq("organization_id", organization.id),
    ]);

    if (propRes.error) {
      setLoadError(propRes.error.message || "Falha ao carregar propostas comunitárias.");
      setLoading(false);
      return;
    }

    const persistedVotes: Record<string, boolean> = {};
    for (const v of votesRes.data ?? []) {
      if (v?.proposal_id) persistedVotes[String(v.proposal_id)] = true;
    }
    setVotedIds(persistedVotes);
    setTotalProposals(propRes.count ?? (propRes.data?.length ?? 0));
    setProposals((propRes.data ?? []).map((row) => mapProposalRow(row as Record<string, any>)));
    setLoading(false);
  }, [organization?.id, isOrgLoading, page]);

  useEffect(() => {
    void loadProposals();
  }, [loadProposals]);

  const filteredProposals = proposals.filter((p) => {
    const matchStatus =
      statusFilter === "all" ||
      (statusFilter === "in_analysis"
        ? p.status === "in_analysis" || p.status === "accepted"
        : p.status === statusFilter);
    const q = search.trim().toLowerCase();
    if (!q) return matchStatus;
    return (
      p.title.toLowerCase().includes(q) ||
      p.bodyText.toLowerCase().includes(q) ||
      p.authorLabel.toLowerCase().includes(q) ||
      p.regionLabel.toLowerCase().includes(q)
    );
  });

  const handleVote = async (id: string) => {
    if (!organization?.id || votedIds[id]) return;
    setActionError(null);
    setBusyId(id);
    try {
      const res = await supportParticipationProposalAction(organization.id, id);
      if (!res.success || !res.data) {
        if ((res as any).alreadyVoted) {
          setVotedIds((prev) => ({ ...prev, [id]: true }));
        }
        setActionError(res.error || "Não foi possível registrar o apoio.");
        return;
      }
      const updated = mapProposalRow(res.data as Record<string, any>);
      setProposals((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setVotedIds((prev) => ({ ...prev, [id]: true }));
    } finally {
      setBusyId(null);
    }
  };

  const openEditProposal = (p: ParticipationRow) => {
    setEditError(null);
    setEditingProposal(p);
    setEditTitle(p.title);
    setEditCategory(p.category);
    setEditDescription(p.description);
  };

  const handleSaveEditProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProposal || !organization?.id) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await updateParticipationProposalAction(organization.id, editingProposal.id, {
        title: editTitle,
        category: editCategory,
        description: editDescription,
      });
      if (!res.success || !res.data) {
        setEditError(res.error || "Não foi possível atualizar a sugestão.");
        return;
      }
      const updated = mapProposalRow(res.data as Record<string, any>);
      setProposals((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setEditingProposal(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteProposal = async (p: ParticipationRow) => {
    if (!organization?.id || !isLeader) return;
    if (!confirm(`Confirmar exclusão da sugestão "${p.title}"?`)) return;
    setBusyId(p.id);
    setActionError(null);
    try {
      const res = await deleteParticipationProposalAction(organization.id, p.id);
      if (!res.success) {
        setActionError(res.error || "Não foi possível excluir a sugestão.");
        return;
      }
      setProposals((prev) => prev.filter((item) => item.id !== p.id));
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (id: string, nextStatus: DbParticipationStatus) => {
    if (!organization?.id) return;
    setActionError(null);
    setBusyId(id);
    try {
      const res = await updateParticipationStatusAction(organization.id, id, nextStatus);
      if (!res.success || !res.data) {
        setActionError(res.error || "Não foi possível atualizar o status.");
        return;
      }
      const updated = mapProposalRow(res.data as Record<string, any>);
      setProposals((prev) => prev.map((p) => (p.id === id ? updated : p)));
    } finally {
      setBusyId(null);
    }
  };

  const handleConvertToLegislative = async (p: ParticipationRow) => {
    if (!organization?.id) return;
    setActionError(null);
    setActionSuccess(null);
    setBusyId(p.id);
    try {
      const targetType = convertTypes[p.id] || "indication";
      const res = await convertParticipationToLegislativeAction(organization.id, p.id, targetType);
      if (!res.success || !res.data) {
        setActionError(res.error || "Não foi possível converter em minuta legislativa.");
        return;
      }
      const updated = mapProposalRow(res.data as Record<string, any>);
      setProposals((prev) => prev.map((item) => (item.id === p.id ? updated : item)));
      const legCode =
        "legislativeItem" in res && res.legislativeItem?.number
          ? res.legislativeItem.number
          : "Minuta";
      setActionSuccess(
        `Sugestão convertida na propositura ${legCode}. Ela já está disponível em Produção Legislativa.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!organization?.id) {
      setFormError("Mandato ativo não identificado.");
      return;
    }

    setIsSaving(true);
    try {
      const res = await createParticipationProposalAction(organization.id, {
        title,
        description,
        category,
        authorName: author,
        neighborhood,
      });

      if (!res.success || !res.data) {
        setFormError(res.error || "Não foi possível registrar a sugestão comunitária.");
        return;
      }

      const persisted = mapProposalRow(res.data as Record<string, any>);
      setProposals((prev) => [persisted, ...prev]);
      setIsNewModalOpen(false);
      setTitle("");
      setAuthor("");
      setNeighborhood("");
      setCategory("infrastructure");
      setDescription("");
      setFormError(null);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Participação Popular", current: true },
      ]}
      topbarActions={
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Nova Ideia Comunitária
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lightbulb className="h-4 w-4" />
            <span>
              <strong>Voz Cidadã e Consultas Públicas</strong> — Espaço para a comunidade sugerir, apoiar ideias e colaborar na construção de proposituras legislativas.
            </span>
          </div>
        </div>

        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <input
              type="text"
              placeholder="Buscar ideia por título, autor, bairro ou descrição..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-white focus:outline-none focus:ring-1 focus:ring-green"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <FilterChip label={`Todas (${proposals.length})`} active={statusFilter === "all"} onClick={() => setStatusFilter("all")} />
            <FilterChip
              label={`Abertas (${proposals.filter((p) => p.status === "submitted").length})`}
              active={statusFilter === "submitted"}
              onClick={() => setStatusFilter("submitted")}
            />
            <FilterChip
              label={`Em Análise (${proposals.filter((p) => p.status === "in_analysis" || p.status === "accepted").length})`}
              active={statusFilter === "in_analysis"}
              onClick={() => setStatusFilter("in_analysis")}
            />
            <FilterChip
              label={`Convertidas em Minuta (${proposals.filter((p) => p.status === "converted_to_proposal").length})`}
              active={statusFilter === "converted_to_proposal"}
              onClick={() => setStatusFilter("converted_to_proposal")}
            />
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        {actionSuccess && (
          <div className="p-3 rounded-lg border border-green/30 bg-mint/30 text-xs text-green flex items-center justify-between gap-3">
            <span>{actionSuccess}</span>
            <Link href="/legislativo" className="font-bold underline shrink-0">
              Abrir Legislativo →
            </Link>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        ) : loadError ? (
          <ErrorState
            title="Erro ao carregar sugestões populares"
            message={loadError}
            retryLabel="Tentar novamente"
            onRetry={loadProposals}
          />
        ) : filteredProposals.length === 0 ? (
          <EmptyState
            title="Nenhuma sugestão comunitária registrada"
            description="Cadastre propostas recebidas em reuniões de bairro, audiências ou consultas públicas."
            actionLabel="Nova Ideia Comunitária"
            onAction={() => setIsNewModalOpen(true)}
          />
        ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {filteredProposals.map((p) => (
              <Card key={p.id} className="border-line flex flex-col justify-between p-4">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant={STATUS_BADGE[p.status]}>
                        {STATUS_LABELS[p.status]}
                      </Badge>
                      <Badge variant="neutral">{CATEGORY_LABELS[p.category]}</Badge>
                    </div>
                    <span className="text-xs font-bold text-green flex items-center gap-1 font-mono shrink-0">
                      <ThumbsUp className="h-3 w-3" /> {p.votes_count}
                    </span>
                  </div>

                  <div className="font-semibold text-ink text-sm leading-tight">{p.title}</div>
                  <p className="text-xs text-muted leading-relaxed line-clamp-4">{p.bodyText}</p>
                </div>

                <div className="pt-3 mt-3 border-t border-line space-y-2 text-xs">
                  <div className="flex items-center justify-between text-muted text-[11px]">
                    <span>Por: <strong>{p.authorLabel}</strong></span>
                    <span>{p.regionLabel}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <select
                      aria-label={`Triagem da sugestão ${p.title}`}
                      value={p.status}
                      disabled={busyId === p.id || Boolean(p.converted_legislative_id)}
                      onChange={(e) => handleStatusChange(p.id, e.target.value as DbParticipationStatus)}
                      className="appearance-none text-[11px] border border-line rounded px-2 py-1 bg-paper text-ink flex-1 cursor-pointer"
                    >
                      <option value="submitted">Enviada / Aberta</option>
                      <option value="in_analysis">Em Análise Técnica</option>
                      <option value="accepted">Aprovada para Pauta</option>
                      <option value="converted_to_proposal" disabled>Convertida em Minuta</option>
                      <option value="rejected">Arquivada / Inviável</option>
                      <option value="archived">Arquivada</option>
                    </select>

                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyId === p.id || Boolean(votedIds[p.id])}
                      onClick={() => handleVote(p.id)}
                    >
                      <ThumbsUp className="h-3.5 w-3.5 mr-1" /> {votedIds[p.id] ? "Apoiado" : "+1"}
                    </Button>
                    <button
                      type="button"
                      onClick={() => openEditProposal(p)}
                      title="Editar sugestão"
                      className="p-1.5 rounded border border-line bg-paper text-muted hover:text-green cursor-pointer"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    {isLeader && (
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => handleDeleteProposal(p)}
                        title="Excluir sugestão"
                        className="p-1.5 rounded border border-line bg-paper text-muted hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {isLeader && !p.converted_legislative_id && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Tipo de propositura"
                          value={convertTypes[p.id] || "indication"}
                          onChange={(e) =>
                            setConvertTypes((prev) => ({
                              ...prev,
                              [p.id]: e.target.value as DbLegislativeType,
                            }))
                          }
                          className="appearance-none text-[11px] border border-line rounded px-2 py-1.5 bg-paper text-ink cursor-pointer"
                        >
                          <option value="indication">Indicação</option>
                          <option value="bill_project">Projeto de Lei</option>
                          <option value="requirement">Requerimento</option>
                          <option value="motion">Moção</option>
                        </select>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busyId === p.id}
                          className="flex-1 text-xs"
                          onClick={() => handleConvertToLegislative(p)}
                        >
                          <FilePlus2 className="h-3.5 w-3.5 mr-1 text-green" />
                          Converter
                        </Button>
                      </div>
                      <Link
                        href={`/ia?tab=document_generator&sourceType=participation&sourceId=${p.id}&topic=${encodeURIComponent(
                          `${p.title} — ${p.description.slice(0, 140)}`
                        )}`}
                        className="block"
                      >
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="w-full text-[11px]"
                        >
                          <Sparkles className="h-3.5 w-3.5 mr-1 text-green" /> Redigir Minuta Completa com IA
                        </Button>
                      </Link>
                    </div>
                  )}

                  {p.converted_legislative_id && (
                    <Link
                      href="/legislativo"
                      className="block text-center text-[11px] font-semibold text-green hover:underline pt-1"
                    >
                      Ver minuta em Produção Legislativa →
                    </Link>
                  )}
                </div>
              </Card>
            ))}
          </div>
          {totalProposals > PROPOSAL_PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted">
              <span>
                Página {page} de {Math.max(1, Math.ceil(totalProposals / PROPOSAL_PAGE_SIZE))} ({totalProposals} sugestões)
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Anterior
                </Button>
                <Button variant="outline" size="sm" disabled={page >= Math.ceil(totalProposals / PROPOSAL_PAGE_SIZE)} onClick={() => setPage((p) => p + 1)}>
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </>
        )}
      </div>

      {/* Modal Nova Ideia */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Enviar Sugestão Comunitária"
      >
        <form onSubmit={handleCreateProposal} className="space-y-4 text-xs">
          <div>
            <label className="font-semibold block mb-1">Título da Ideia / Proposta *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Melhoria da iluminação pública e áreas de lazer"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Autor / Liderança</label>
              <Input
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Ex.: Associação de Moradores"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Bairro / Comunidade</label>
              <Input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Ex.: Centro ou Comunidade Rural"
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Área Temática</label>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as DbParticipationCategory)}
              options={[
                { value: "infrastructure", label: "Infraestrutura e Obras" },
                { value: "health", label: "Saúde" },
                { value: "education", label: "Educação" },
                { value: "security", label: "Segurança Pública" },
                { value: "transport", label: "Transporte e Mobilidade" },
                { value: "culture", label: "Cultura e Esporte" },
                { value: "environment", label: "Meio Ambiente" },
                { value: "social", label: "Assistência Social" },
                { value: "other", label: "Outros Temas" },
              ]}
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Descrição e Justificativa *</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explique como essa medida beneficia o bairro ou a cidade..."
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
              {isSaving ? "Publicando..." : "Publicar Ideia"}
            </Button>
          </div>
        </form>
      </Modal>
      {/* Modal Editar Ideia Comunitária */}
      <Modal
        isOpen={!!editingProposal}
        onClose={() => setEditingProposal(null)}
        title={`Editar Sugestão — ${editingProposal?.title ?? ""}`}
      >
        <form onSubmit={handleSaveEditProposal} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{editError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Título *</label>
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold block mb-1">Área Temática</label>
            <Select
              value={editCategory}
              onChange={(e) => setEditCategory(e.target.value as DbParticipationCategory)}
              options={[
                { value: "infrastructure", label: "Infraestrutura e Obras" },
                { value: "health", label: "Saúde" },
                { value: "education", label: "Educação" },
                { value: "security", label: "Segurança Pública" },
                { value: "transport", label: "Transporte e Mobilidade" },
                { value: "culture", label: "Cultura e Esporte" },
                { value: "environment", label: "Meio Ambiente" },
                { value: "social", label: "Assistência Social" },
                { value: "other", label: "Outros Temas" },
              ]}
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Descrição Completa *</label>
            <Textarea rows={4} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingProposal(null)}>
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
