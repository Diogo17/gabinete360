"use client";

import React, { useState, useEffect, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { NormMarkupRenderer } from "../../components/norm-markup-renderer";
import {
  archiveNormDocumentAction,
  createNormArticleNodeAction,
  deleteNormNodeSafeAction,
  getNormSourcePdfUrlAction,
  getNormTreeAction,
  listNormDocumentsAction,
  registerNormNodeAmendmentAction,
  restoreNormDocumentAction,
  updateNormDocumentMetadataAction,
  upsertNormStructureNodeAction,
} from "../../lib/actions/living-norms";
import { computeWordDiffTokens } from "../../lib/legislative/version-compare";
import type {
  NormChangeKind,
  NormCode,
  NormDocument,
  NormNode,
  NormNodeType,
} from "@gabinete360/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  NoticeBanner,
  Select,
  SkeletonLoader,
  Textarea,
} from "@gabinete360/ui";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  CalendarClock,
  Edit3,
  FileText,
  History,
  ListTree,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";

interface TimelineChangeItem {
  version_id: string;
  norm_node_id: string;
  code_label: string;
  path_breadcrumb: string;
  change_kind: NormChangeKind;
  amending_norm_title: string;
  effective_date: string;
  change_summary: string;
  sort_order: number;
}

function getEffectiveMarkupAsOf(node: NormNode, asOfDate: string): {
  markup: string;
  clean: string;
  status: string;
} {
  if (!asOfDate || !node.versions || node.versions.length === 0) {
    return {
      markup: node.consolidated_markup,
      clean: node.clean_text,
      status: node.status,
    };
  }
  const eligible = node.versions.filter((v) => v.effective_date <= asOfDate);
  if (eligible.length === 0) {
    return {
      markup: `(Dispositivo ainda não existia em ${asOfDate} — incluído posteriormente em ${node.versions[0]?.effective_date || "—"})`,
      clean: "",
      status: "nao_vigente",
    };
  }
  const latestEligible = eligible[eligible.length - 1]!;
  // Se a versão mais recente do banco também já estava vigente nessa data, exibe o consolidado atual completo
  if (eligible.length === node.versions.length) {
    return {
      markup: node.consolidated_markup,
      clean: node.clean_text,
      status: node.status,
    };
  }
  return {
    markup: latestEligible.text_content,
    clean: latestEligible.text_content.replace(/<\/?del>/g, ""),
    status: latestEligible.change_kind === "revogacao" ? "revogado" : "vigente_na_data",
  };
}

function NormasVivasContent() {
  const { organization } = useOrganization();
  const searchParams = useSearchParams();
  const paramDocId = searchParams.get("doc");
  const paramNodeId = searchParams.get("node");

  const [documents, setDocuments] = useState<NormDocument[]>([]);
  const [archivedDocuments, setArchivedDocuments] = useState<NormDocument[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [activeDocId, setActiveDocId] = useState<string>("");
  const [activeDoc, setActiveDoc] = useState<NormDocument | null>(null);
  const [nodes, setNodes] = useState<NormNode[]>([]);
  const [recentChanges, setRecentChanges] = useState<TimelineChangeItem[]>([]);
  const [canManageNorms, setCanManageNorms] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Filters & view state
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"consolidated" | "clean">("consolidated");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [asOfDate, setAsOfDate] = useState("");
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(paramNodeId);

  // Modals
  const [amendTarget, setAmendTarget] = useState<NormNode | null>(null);
  const [amendForm, setAmendForm] = useState({
    changeKind: "redacao_dada" as Exclude<NormChangeKind, "original">,
    amendingNormTitle: "",
    effectiveDate: new Date().toISOString().slice(0, 10),
    changeSummary: "",
    newText: "",
  });
  const [savingAmend, setSavingAmend] = useState(false);

  const [historyTarget, setHistoryTarget] = useState<NormNode | null>(null);
  const [newNodeOpen, setNewNodeOpen] = useState(false);
  const [newNodeForm, setNewNodeForm] = useState({
    parentId: "",
    codeLabel: "",
    heading: "",
    textContent: "",
    amendingNormTitle: "",
    effectiveDate: new Date().toISOString().slice(0, 10),
    changeSummary: "",
  });

  const [chamberLabel, setChamberLabel] = useState("Câmara Municipal");
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editDocModalOpen, setEditDocModalOpen] = useState(false);
  const [editDocForm, setEditDocForm] = useState({
    normCode: "LOM" as NormCode,
    normNumber: "",
    normYear: "",
    title: "",
    subtitle: "",
    publicationDate: "",
  });
  const [structModalOpen, setStructModalOpen] = useState(false);
  const [structForm, setStructForm] = useState({
    nodeId: "",
    parentId: "",
    nodeType: "capitulo" as Exclude<NormNodeType, "artigo" | "paragrafo" | "inciso" | "alinea">,
    codeLabel: "",
    heading: "",
  });
  const [importingNorm, setImportingNorm] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importForm, setImportForm] = useState({
    normCode: "LOM" as NormCode,
    normNumber: "1",
    normYear: String(new Date().getFullYear()),
    title: "",
    subtitle: "",
    publicationDate: new Date().toISOString().slice(0, 10),
    rawText: "",
  });

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await listNormDocumentsAction(organization?.id);
    if (!res.success) {
      setError(res.error || "Não foi possível carregar as normas consolidadas.");
      setLoading(false);
      return;
    }
    const docs = res.documents ?? [];
    setDocuments(docs);
    setArchivedDocuments(res.archivedDocuments ?? []);
    setCanManageNorms(Boolean(res.canManageNorms));
    if (res.chamberName) setChamberLabel(res.chamberName);
    const chosenId =
      (paramDocId && docs.some((d) => d.id === paramDocId) ? paramDocId : docs[0]?.id) || "";
    setActiveDocId(chosenId);
    if (!chosenId) {
      setActiveDoc(null);
      setNodes([]);
      setRecentChanges([]);
      setLoading(false);
    }
  }, [organization?.id, paramDocId]);

  const handleImportNorm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setImportingNorm(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("organizationId", organization.id);
      fd.set("normCode", importForm.normCode);
      fd.set("normNumber", importForm.normNumber);
      fd.set("normYear", importForm.normYear);
      fd.set("title", importForm.title);
      fd.set("subtitle", importForm.subtitle);
      fd.set("publicationDate", importForm.publicationDate);
      fd.set("rawText", importForm.rawText);
      if (importFile) {
        fd.set("file", importFile);
      }

      const res = await fetch("/api/normas/import-pdf", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Falha ao importar norma para a Câmara.");
        return;
      }

      setImportModalOpen(false);
      setImportFile(null);
      setImportForm({
        normCode: "RI",
        normNumber: "1",
        normYear: String(new Date().getFullYear()),
        title: "",
        subtitle: "",
        publicationDate: new Date().toISOString().slice(0, 10),
        rawText: "",
      });
      setSuccess(
        `Norma indexada com sucesso (${json.nodesCount ?? 0} dispositivos / ${json.articlesCount ?? 0} artigos consolidados).`
      );
      await loadDocuments();
      if (json.documentId) setActiveDocId(String(json.documentId));
    } finally {
      setImportingNorm(false);
    }
  };

  const handleArchiveActiveDoc = async () => {
    if (!activeDoc) return;
    if (typeof window !== "undefined" && !window.confirm(`Arquivar "${activeDoc.title}" da listagem ativa?`)) {
      return;
    }
    setError(null);
    const res = await archiveNormDocumentAction(activeDoc.id);
    if (!res.success) {
      setError(res.error || "Não foi possível arquivar esta norma.");
      return;
    }
    setSuccess("Norma arquivada da listagem ativa.");
    await loadDocuments();
  };

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const loadTree = useCallback(async (docId: string) => {
    if (!docId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await getNormTreeAction(docId);
      if (!res.success) {
        setError(res.error || "Falha ao carregar artigos da norma.");
        return;
      }
      setActiveDoc(res.document ?? null);
      setNodes(res.nodes ?? []);
      setRecentChanges(res.recentChanges ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeDocId) {
      void loadTree(activeDocId);
    }
  }, [activeDocId, loadTree]);

  useEffect(() => {
    if (!loading && highlightedNodeId) {
      const el = document.getElementById(`norm-node-${highlightedNodeId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }, [loading, highlightedNodeId]);

  const scrollToNode = (nodeId: string) => {
    setHighlightedNodeId(nodeId);
    const el = document.getElementById(`norm-node-${nodeId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleApplyAmendment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amendTarget) return;
    setSavingAmend(true);
    setError(null);
    try {
      const res = await registerNormNodeAmendmentAction({
        normNodeId: amendTarget.id,
        changeKind: amendForm.changeKind,
        amendingNormTitle: amendForm.amendingNormTitle,
        effectiveDate: amendForm.effectiveDate,
        changeSummary: amendForm.changeSummary,
        newText: amendForm.newText,
      });
      if (!res.success) {
        setError(res.error || "Falha ao registrar alteração.");
        return;
      }
      setAmendTarget(null);
      setSuccess("Alteração consolidada com histórico riscado e registro de data.");
      if (activeDocId) await loadTree(activeDocId);
    } finally {
      setSavingAmend(false);
    }
  };

  const handleCreateNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDocId) return;
    setSavingAmend(true);
    setError(null);
    try {
      const res = await createNormArticleNodeAction({
        normDocumentId: activeDocId,
        parentId: newNodeForm.parentId || null,
        codeLabel: newNodeForm.codeLabel,
        heading: newNodeForm.heading,
        textContent: newNodeForm.textContent,
        amendingNormTitle: newNodeForm.amendingNormTitle,
        effectiveDate: newNodeForm.effectiveDate,
        changeSummary: newNodeForm.changeSummary,
      });
      if (!res.success) {
        setError(res.error || "Não foi possível incluir o dispositivo.");
        return;
      }
      setNewNodeOpen(false);
      setNewNodeForm({
        parentId: "",
        codeLabel: "",
        heading: "",
        textContent: "",
        amendingNormTitle: "",
        effectiveDate: new Date().toISOString().slice(0, 10),
        changeSummary: "",
      });
      setSuccess("Novo artigo incluído e consolidado na norma.");
      await loadTree(activeDocId);
      if (res.nodeId) setHighlightedNodeId(res.nodeId);
    } finally {
      setSavingAmend(false);
    }
  };

  const structuralNodes = nodes.filter(
    (n) => n.node_type === "titulo" || n.node_type === "capitulo" || n.node_type === "secao"
  );

  const qLower = search.trim().toLowerCase();
  const filteredNodes = nodes.filter((n) => {
    if (onlyChanged && n.node_type === "artigo" && n.status === "vigente") {
      return false;
    }
    if (!qLower) return true;
    return (
      n.code_label.toLowerCase().includes(qLower) ||
      n.heading.toLowerCase().includes(qLower) ||
      n.path_breadcrumb.toLowerCase().includes(qLower) ||
      n.clean_text.toLowerCase().includes(qLower) ||
      n.consolidated_markup.toLowerCase().includes(qLower)
    );
  });

  const articleCount = nodes.filter((n) => n.node_type === "artigo").length;
  const changedCount = nodes.filter((n) => n.node_type === "artigo" && n.status !== "vigente").length;

  const wordDiffPreview =
    amendTarget && amendForm.changeKind !== "revogacao"
      ? computeWordDiffTokens(amendTarget.clean_text || "", amendForm.newText || "")
      : [];

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Legislação Municipal & Regimento", current: true },
      ]}
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => window.dispatchEvent(new CustomEvent("gabinete360:open-norm-lookup"))}
          >
            <Search className="h-3.5 w-3.5 mr-1" /> Busca Rápida (Ctrl+K)
          </Button>
          {canManageNorms && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setImportModalOpen(true)}
            >
              <Upload className="h-3.5 w-3.5 mr-1" /> Importar LOM / RI (PDF)
            </Button>
          )}
          {activeDocId && canManageNorms && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setStructForm({
                    nodeId: "",
                    parentId: "",
                    nodeType: "capitulo",
                    codeLabel: "",
                    heading: "",
                  });
                  setStructModalOpen(true);
                }}
              >
                <ListTree className="h-3.5 w-3.5 mr-1" /> + Bloco / Capítulo
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setNewNodeOpen(true)}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Incluir Artigo
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {success && (
          <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-xs text-green font-semibold flex items-center justify-between">
            <span>{success}</span>
            <button type="button" onClick={() => setSuccess(null)} className="underline cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        <NoticeBanner variant="institutional">
          <strong>Leis & Regimento Vivos (Padrão Consolidação Federal / SAPL):</strong>{" "}
          Toda alteração ou revogação preserva o texto anterior{" "}
          <span className="line-through text-red">riscado no próprio dispositivo</span>, registra a{" "}
          <strong>data da alteração</strong>, a <strong>norma alteradora</strong> e o{" "}
          <strong>resumo do que mudou</strong>. Pressione <strong>Ctrl+K</strong> em qualquer tela para consultar artigos ao vivo durante o Plenário.
        </NoticeBanner>

        {/* Seletor de Norma + Barra de Controles */}
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {documents.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => {
                      setActiveDocId(doc.id);
                      setHighlightedNodeId(null);
                    }}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      activeDocId === doc.id
                        ? "bg-green text-white border-green shadow-xs"
                        : "bg-paper text-ink border-line hover:bg-card"
                    }`}
                  >
                    {doc.norm_code === "LOM"
                      ? "Lei Orgânica Municipal (LOM)"
                      : doc.norm_code === "RI"
                        ? "Regimento Interno (RI)"
                        : `${doc.norm_code} nº ${doc.norm_number}/${doc.norm_year}`}
                  </button>
                ))}
              </div>

              {activeDoc && (
                <div className="text-[11px] text-muted flex flex-wrap items-center gap-2">
                  <Badge variant="green">{articleCount} artigos</Badge>
                  <Badge variant="blue">{changedCount} com alterações/riscados</Badge>
                  {activeDoc.last_consolidated_label && (
                    <span>
                      Última atualização: <strong className="text-ink">{activeDoc.last_consolidated_label}</strong>
                    </span>
                  )}
                  {activeDoc.source_pdf_path && (
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await getNormSourcePdfUrlAction(activeDoc.id);
                        if (r.success && r.signedUrl) window.open(r.signedUrl, "_blank", "noopener,noreferrer");
                        else setError(r.error || "PDF fonte indisponível.");
                      }}
                      className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[11px] text-green hover:bg-mint/30 cursor-pointer"
                    >
                      <FileText className="h-3 w-3" /> PDF Original
                    </button>
                  )}
                  {canManageNorms && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditDocForm({
                            normCode: activeDoc.norm_code,
                            normNumber: activeDoc.norm_number,
                            normYear: String(activeDoc.norm_year),
                            title: activeDoc.title,
                            subtitle: activeDoc.subtitle || "",
                            publicationDate: activeDoc.publication_date || "",
                          });
                          setEditDocModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-mint/30 cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3" /> Editar Metadados
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleArchiveActiveDoc()}
                        className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[11px] text-muted hover:text-red hover:border-red/40 cursor-pointer"
                      >
                        <Archive className="h-3 w-3" /> Arquivar Norma
                      </button>
                    </>
                  )}
                  {canManageNorms && archivedDocuments.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowArchived((s) => !s)}
                      className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 cursor-pointer"
                    >
                      <ArchiveRestore className="h-3 w-3" /> Arquivadas ({archivedDocuments.length})
                    </button>
                  )}
                </div>
              )}
            </div>

            {showArchived && archivedDocuments.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 space-y-2 text-xs">
                <div className="font-bold text-ink">Normas Arquivadas ({archivedDocuments.length}) — Clique em Restaurar para reativar a vigência</div>
                <div className="space-y-1.5">
                  {archivedDocuments.map((ad) => (
                    <div key={ad.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-card p-2">
                      <div>
                        <strong>{ad.norm_code} nº {ad.norm_number}/{ad.norm_year}</strong> — {ad.title}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const r = await restoreNormDocumentAction(ad.id);
                          if (!r.success) setError(r.error || "Erro ao restaurar norma.");
                          else {
                            setSuccess(`Norma "${ad.title}" restaurada com sucesso.`);
                            setShowArchived(false);
                            await loadDocuments();
                          }
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" /> Restaurar Norma
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 pt-2 border-t border-line items-center min-w-0">
              <div className="lg:col-span-5 relative min-w-0">
                <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar artigo (Art. 52, 125-A), capítulo ou palavra..."
                  className="min-h-[44px] lg:min-h-0 lg:h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-xs text-ink focus:border-green focus:outline-none"
                />
              </div>

              <div className="lg:col-span-3 flex items-center gap-1.5 text-xs min-w-0">
                <CalendarClock className="h-3.5 w-3.5 text-muted shrink-0" />
                <input
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  title="Viajar no tempo: ver texto como estava até esta data"
                  className="min-h-[44px] lg:min-h-0 lg:h-9 w-full min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                />
                {asOfDate && (
                  <button
                    type="button"
                    onClick={() => setAsOfDate("")}
                    className="text-[11px] text-green underline cursor-pointer shrink-0"
                  >
                    Hoje
                  </button>
                )}
              </div>

              <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-start lg:justify-end gap-1.5 text-xs min-w-0">
                <button
                  type="button"
                  onClick={() => setOnlyChanged((p) => !p)}
                  className={`min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-md border font-semibold cursor-pointer ${
                    onlyChanged
                      ? "bg-tag-amberBg border-gold/40 text-tag-amberText"
                      : "bg-paper border-line text-ink hover:bg-card"
                  }`}
                >
                  Só Alterados ({changedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("consolidated")}
                  className={`min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-md border font-semibold cursor-pointer ${
                    viewMode === "consolidated"
                      ? "bg-mint/50 border-green text-tag-greenText"
                      : "bg-paper border-line text-muted"
                  }`}
                >
                  Texto c/ Riscados
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("clean")}
                  className={`min-h-[40px] lg:min-h-0 px-2.5 py-1.5 rounded-md border font-semibold cursor-pointer ${
                    viewMode === "clean"
                      ? "bg-mint/50 border-green text-tag-greenText"
                      : "bg-paper border-line text-muted"
                  }`}
                >
                  Texto Limpo
                </button>
              </div>
            </div>
          </CardContent>
        </Card>

        {loading ? (
          <SkeletonLoader variant="card" count={4} />
        ) : documents.length === 0 ? (
          <Card>
            <CardContent className="p-8 text-center space-y-3">
              <BookOpen className="h-10 w-10 text-green mx-auto opacity-75" />
              <div className="font-heading text-base font-bold text-ink">
                Nenhuma norma cadastrada para {chamberLabel}
              </div>
              <p className="text-xs text-muted max-w-xl mx-auto">
                Importe a Lei Orgânica Municipal (LOM), o Regimento Interno (RI) ou Leis Locais via PDF oficial ou texto estruturado. Cada Câmara mantém sua própria legislação isolada e indexada para consulta ao vivo (Ctrl+K) e geração de minutas por IA.
              </p>
              {canManageNorms && (
                <div className="pt-2">
                  <Button type="button" variant="primary" size="sm" onClick={() => setImportModalOpen(true)}>
                    <Upload className="h-3.5 w-3.5 mr-1" /> Importar Lei Orgânica / Regimento Interno
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start min-w-0">
            {/* Esquerda: Índice Estrutural */}
            <Card className="lg:col-span-3 lg:sticky lg:top-20 max-h-[50vh] lg:max-h-[75vh] flex flex-col min-w-0">
              <CardHeader className="py-3 border-b border-line">
                <CardTitle className="text-xs flex items-center gap-1.5">
                  <ListTree className="h-3.5 w-3.5 text-green" /> Estrutura da Norma ({structuralNodes.length})
                </CardTitle>
              </CardHeader>
              <div className="overflow-y-auto p-2 space-y-1 text-[11px]">
                {structuralNodes.map((sn) => (
                  <button
                    key={sn.id}
                    type="button"
                    onClick={() => scrollToNode(sn.id)}
                    className={`w-full text-left px-2 py-1.5 rounded hover:bg-mint/30 transition-colors cursor-pointer ${
                      sn.node_type === "titulo"
                        ? "font-bold text-ink"
                        : sn.node_type === "capitulo"
                          ? "pl-4 font-semibold text-ink/90"
                          : "pl-6 text-muted"
                    }`}
                  >
                    <div className="truncate">{sn.code_label}</div>
                    {sn.heading && <div className="text-[10px] text-muted truncate">{sn.heading}</div>}
                  </button>
                ))}
              </div>
            </Card>

            {/* Centro: Artigos Consolidados */}
            <div className="lg:col-span-6 space-y-3">
              {activeDoc && (
                <div className="rounded-xl border border-line bg-card p-4">
                  <div className="flex items-center gap-2 text-xs text-green font-bold">
                    <BookOpen className="h-4 w-4" />
                    <span>{activeDoc.norm_code}</span>
                  </div>
                  <h2 className="font-heading text-base font-bold text-ink mt-1">{activeDoc.title}</h2>
                  {activeDoc.subtitle && (
                    <p className="text-xs text-muted mt-0.5">{activeDoc.subtitle}</p>
                  )}
                </div>
              )}

              {filteredNodes.length === 0 ? (
                <Card className="p-8 text-center text-xs text-muted">
                  Nenhum dispositivo encontrado para os filtros aplicados.
                </Card>
              ) : (
                filteredNodes.map((n) => {
                  const isHighlighted = highlightedNodeId === n.id;

                  if (n.node_type !== "artigo") {
                    return (
                      <div
                        key={n.id}
                        id={`norm-node-${n.id}`}
                        className={`rounded-lg border px-4 py-2.5 flex items-start justify-between gap-2 ${
                          n.node_type === "titulo"
                            ? "bg-green/10 border-green/30 mt-4"
                            : n.node_type === "capitulo"
                              ? "bg-paper border-line mt-2"
                              : "bg-paper/40 border-line/70"
                        }`}
                      >
                        <div>
                          <div className="font-heading font-bold text-xs text-ink">{n.code_label}</div>
                          {n.heading && (
                            <div className="text-[11px] font-semibold text-muted">{n.heading}</div>
                          )}
                        </div>
                        {canManageNorms && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title="Editar título/capítulo"
                              onClick={() => {
                                setStructForm({
                                  nodeId: n.id,
                                  parentId: n.parent_id || "",
                                  nodeType: (["titulo", "capitulo", "secao"].includes(n.node_type)
                                    ? n.node_type
                                    : "capitulo") as Exclude<NormNodeType, "artigo" | "paragrafo" | "inciso" | "alinea">,
                                  codeLabel: n.code_label,
                                  heading: n.heading || "",
                                });
                                setStructModalOpen(true);
                              }}
                              className="p-1 text-muted hover:text-green cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Remover bloco estrutural (apenas se vazio)"
                              onClick={async () => {
                                const r = await deleteNormNodeSafeAction(n.id);
                                if (!r.success) setError(r.error || "Erro ao excluir bloco.");
                                else {
                                  setSuccess(`Bloco "${n.code_label}" removido.`);
                                  await loadTree(activeDocId);
                                }
                              }}
                              className="p-1 text-muted hover:text-red cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }

                  const effective = getEffectiveMarkupAsOf(n, asOfDate);

                  return (
                    <Card
                      key={n.id}
                      id={`norm-node-${n.id}`}
                      className={`transition-all ${
                        isHighlighted
                          ? "ring-2 ring-green border-green bg-mint/10"
                          : n.status === "revogado"
                            ? "border-red/25 bg-red/5"
                            : ""
                      }`}
                    >
                      <CardContent className="p-4 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-line/70">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-heading font-bold text-sm text-ink">
                                {n.code_label}
                              </span>
                              {n.status === "alterado" && <Badge variant="blue">Alterado</Badge>}
                              {n.status === "incluido" && <Badge variant="green">Incluído</Badge>}
                              {n.status === "revogado" && <Badge variant="red">Revogado</Badge>}
                              {n.status === "suspenso_adi" && <Badge variant="amber">Suspenso ADI</Badge>}
                            </div>
                            <div className="text-[10px] text-muted mt-0.5">{n.path_breadcrumb}</div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-[11px]"
                              onClick={() => setHistoryTarget(n)}
                            >
                              <History className="h-3 w-3 mr-1" /> Histórico ({n.versions?.length || 1})
                            </Button>
                            {canManageNorms && (
                              <>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-[11px] border-green/40 text-green"
                                  onClick={() => {
                                    setAmendTarget(n);
                                    setAmendForm({
                                      changeKind: "redacao_dada",
                                      amendingNormTitle: "",
                                      effectiveDate: new Date().toISOString().slice(0, 10),
                                      changeSummary: "",
                                      newText: n.clean_text || "",
                                    });
                                  }}
                                >
                                  <Edit3 className="h-3 w-3 mr-1" /> Alterar / Revogar
                                </Button>
                                {(n.versions?.length ?? 1) <= 1 && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-1.5 text-red"
                                    title="Remover artigo sem histórico de emendas"
                                    onClick={async () => {
                                      const r = await deleteNormNodeSafeAction(n.id);
                                      if (!r.success) setError(r.error || "Não foi possível remover o artigo.");
                                      else {
                                        setSuccess(`Dispositivo "${n.code_label}" removido.`);
                                        await loadTree(activeDocId);
                                      }
                                    }}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        {n.last_change_norm && (
                          <div className="rounded border border-blue/25 bg-blue/5 px-2.5 py-1.5 text-[11px] text-ink">
                            <strong className="text-blue">
                              Alteração ({n.last_change_date || "data histórica"}):
                            </strong>{" "}
                            {n.last_change_norm}
                            {n.last_change_summary ? ` — ${n.last_change_summary}` : ""}
                          </div>
                        )}

                        <NormMarkupRenderer
                          markup={effective.markup}
                          cleanText={effective.clean}
                          mode={viewMode}
                        />
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>

            {/* Direita: Diário Cronológico de Alterações */}
            <Card className="lg:col-span-3 lg:sticky lg:top-20 max-h-[75vh] flex flex-col">
              <CardHeader className="py-3 border-b border-line">
                <CardTitle className="text-xs flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-blue" /> Diário de Alterações ({recentChanges.length})
                </CardTitle>
              </CardHeader>
              <div className="overflow-y-auto p-2.5 space-y-2 text-[11px]">
                {recentChanges.length === 0 ? (
                  <div className="p-4 text-center text-muted">
                    Nenhuma alteração registrada ainda.
                  </div>
                ) : (
                  recentChanges.map((chg) => (
                    <button
                      key={chg.version_id}
                      type="button"
                      onClick={() => scrollToNode(chg.norm_node_id)}
                      className="w-full text-left p-2.5 rounded-lg border border-line bg-paper/40 hover:bg-mint/30 space-y-1 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-ink">{chg.code_label}</span>
                        <Badge
                          variant={
                            chg.change_kind === "revogacao"
                              ? "red"
                              : chg.change_kind === "inclusao"
                                ? "green"
                                : "blue"
                          }
                        >
                          {chg.effective_date}
                        </Badge>
                      </div>
                      <div className="font-medium text-blue line-clamp-2">{chg.amending_norm_title}</div>
                      {chg.change_summary && (
                        <div className="text-[10px] text-muted line-clamp-2">{chg.change_summary}</div>
                      )}
                    </button>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}
      </div>

      {/* Modal: Registrar Alteração / Revogação com Word-Diff Riscado Ao Vivo */}
      <Modal
        isOpen={Boolean(amendTarget)}
        onClose={() => setAmendTarget(null)}
        title={`Consolidar Alteração — ${amendTarget?.code_label ?? ""}`}
        description="O texto anterior permanecerá visível e riscado no corpo da norma, acompanhado da data, norma alteradora e o que mudou."
        size="lg"
      >
        <form onSubmit={handleApplyAmendment} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Tipo de Modificação *"
              value={amendForm.changeKind}
              onChange={(e) =>
                setAmendForm({
                  ...amendForm,
                  changeKind: e.target.value as Exclude<NormChangeKind, "original">,
                })
              }
              options={[
                { value: "redacao_dada", label: "Nova Redação (risca anterior)" },
                { value: "inclusao", label: "Acréscimo / Inclusão no Artigo" },
                { value: "revogacao", label: "Revogação Total (risca tudo)" },
                { value: "suspensao_adi", label: "Suspensão Judicial / ADI" },
              ]}
            />
            <Input
              label="Norma Alteradora *"
              placeholder="Ex.: Emenda à LOM nº 23/2026 ou Resolução nº 3/2026"
              value={amendForm.amendingNormTitle}
              onChange={(e) => setAmendForm({ ...amendForm, amendingNormTitle: e.target.value })}
              required
            />
            <Input
              label="Data da Alteração *"
              type="date"
              value={amendForm.effectiveDate}
              onChange={(e) => setAmendForm({ ...amendForm, effectiveDate: e.target.value })}
              required
            />
          </div>

          <Input
            label="O que foi alterado (Resumo para o Diário de Alterações) *"
            placeholder="Ex.: Alterou prazo de resposta de requerimentos para 10 dias úteis."
            value={amendForm.changeSummary}
            onChange={(e) => setAmendForm({ ...amendForm, changeSummary: e.target.value })}
            required
          />

          {amendForm.changeKind !== "revogacao" && (
            <>
              <div>
                <label className="font-semibold block mb-1">Novo Texto Consolidado *</label>
                <Textarea
                  rows={6}
                  value={amendForm.newText}
                  onChange={(e) => setAmendForm({ ...amendForm, newText: e.target.value })}
                  required
                />
              </div>

              {/* Preview Word-by-Word LCS */}
              <div className="rounded-lg border border-line bg-paper/50 p-3 space-y-1.5">
                <div className="text-[11px] font-bold text-ink">
                  Pré-visualização Comparativa (Riscado = Removido | Verde = Adicionado):
                </div>
                <div className="text-xs leading-relaxed whitespace-pre-wrap">
                  {wordDiffPreview.map((tok, i) =>
                    tok.kind === "removed" ? (
                      <del key={i} className="line-through text-red bg-red/10 px-0.5 rounded-sm">
                        {tok.text}
                      </del>
                    ) : tok.kind === "added" ? (
                      <ins key={i} className="no-underline bg-mint/60 text-tag-greenText font-semibold px-0.5 rounded-sm">
                        {tok.text}
                      </ins>
                    ) : (
                      <React.Fragment key={i}>{tok.text}</React.Fragment>
                    )
                  )}
                </div>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setAmendTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={savingAmend}>
              {savingAmend ? "Consolidando..." : "Publicar Alteração com Riscado"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Histórico de Versões do Artigo */}
      <Modal
        isOpen={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={`Histórico Temporal — ${historyTarget?.code_label ?? ""}`}
        description={historyTarget?.path_breadcrumb}
        size="lg"
      >
        <div className="space-y-3 text-xs max-h-[65vh] overflow-y-auto">
          {(historyTarget?.versions ?? []).map((v, idx) => {
            const isLatest = idx === (historyTarget?.versions?.length || 1) - 1;
            return (
              <div
                key={v.id}
                className={`rounded-lg border p-3 space-y-1.5 ${
                  isLatest ? "border-green/40 bg-mint/20" : "border-line bg-paper/40"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-ink">
                    Versão {v.version_order} — {v.amending_norm_title}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={isLatest ? "green" : "neutral"}>{v.effective_date}</Badge>
                    <Badge variant={v.change_kind === "revogacao" ? "red" : "blue"}>{v.change_kind}</Badge>
                  </div>
                </div>
                {v.change_summary && (
                  <div className="text-[11px] text-muted">
                    <strong>O que mudou:</strong> {v.change_summary}
                  </div>
                )}
                <NormMarkupRenderer
                  markup={v.text_content}
                  mode={isLatest ? "consolidated" : "clean"}
                  className={!isLatest ? "line-through text-muted" : ""}
                />
              </div>
            );
          })}
        </div>
      </Modal>

      {/* Modal: Incluir Novo Artigo / Dispositivo */}
      <Modal
        isOpen={newNodeOpen}
        onClose={() => setNewNodeOpen(false)}
        title="Incluir Novo Artigo / Dispositivo na Norma"
      >
        <form onSubmit={handleCreateNode} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Identificação do Artigo *"
              placeholder="Ex.: Art. 125-B"
              value={newNodeForm.codeLabel}
              onChange={(e) => setNewNodeForm({ ...newNodeForm, codeLabel: e.target.value })}
              required
            />
            <Select
              label="Capítulo / Seção de Destino"
              value={newNodeForm.parentId}
              onChange={(e) => setNewNodeForm({ ...newNodeForm, parentId: e.target.value })}
            >
              <option value="">Final da Norma</option>
              {structuralNodes.map((sn) => (
                <option key={sn.id} value={sn.id}>
                  {sn.code_label} {sn.heading ? `— ${sn.heading.slice(0, 45)}` : ""}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Norma que Incluiu *"
              placeholder="Ex.: Emenda à LOM nº 23/2026"
              value={newNodeForm.amendingNormTitle}
              onChange={(e) => setNewNodeForm({ ...newNodeForm, amendingNormTitle: e.target.value })}
              required
            />
            <Input
              label="Data de Vigência *"
              type="date"
              value={newNodeForm.effectiveDate}
              onChange={(e) => setNewNodeForm({ ...newNodeForm, effectiveDate: e.target.value })}
              required
            />
          </div>
          <Input
            label="O que foi incluído (Resumo) *"
            placeholder="Ex.: Institui regra de transparência digital em plenário."
            value={newNodeForm.changeSummary}
            onChange={(e) => setNewNodeForm({ ...newNodeForm, changeSummary: e.target.value })}
            required
          />
          <div>
            <label className="font-semibold block mb-1">Texto do Novo Artigo *</label>
            <Textarea
              rows={5}
              value={newNodeForm.textContent}
              onChange={(e) => setNewNodeForm({ ...newNodeForm, textContent: e.target.value })}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setNewNodeOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={savingAmend}>
              {savingAmend ? "Incluindo..." : "Incluir na Norma"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Importar LOM / RI / Norma por PDF ou Texto */}
      <Modal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title={`Importar Norma Oficial — ${chamberLabel}`}
        description="Envie o PDF oficial da Lei Orgânica ou Regimento Interno (extração automática via IA) e/ou cole o texto estruturado (Título, Capítulo, Art. 1º...)."
        size="lg"
      >
        <form onSubmit={handleImportNorm} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Espécie Normativa *"
              value={importForm.normCode}
              onChange={(e) => setImportForm({ ...importForm, normCode: e.target.value as NormCode })}
            >
              <option value="LOM">Lei Orgânica Municipal (LOM)</option>
              <option value="RI">Regimento Interno (RI)</option>
              <option value="LEI">Lei Ordinária Municipal (LEI)</option>
              <option value="LC">Lei Complementar (LC)</option>
              <option value="RES">Resolução da Câmara (RES)</option>
              <option value="DL">Decreto Legislativo (DL)</option>
              <option value="OTHER">Outro Diploma Local</option>
            </Select>
            <Input
              label="Número *"
              placeholder="Ex.: 1"
              value={importForm.normNumber}
              onChange={(e) => setImportForm({ ...importForm, normNumber: e.target.value })}
              required
            />
            <Input
              label="Ano *"
              type="number"
              min={1900}
              max={2100}
              value={importForm.normYear}
              onChange={(e) => setImportForm({ ...importForm, normYear: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <Input
                label="Título Oficial da Norma *"
                placeholder="Ex.: Lei Orgânica do Município de Bonito de Minas"
                value={importForm.title}
                onChange={(e) => setImportForm({ ...importForm, title: e.target.value })}
                required
              />
            </div>
            <Input
              label="Data de Publicação"
              type="date"
              value={importForm.publicationDate}
              onChange={(e) => setImportForm({ ...importForm, publicationDate: e.target.value })}
            />
          </div>

          <Input
            label="Subtítulo / Ementa (opcional)"
            placeholder={`Ex.: Texto consolidado pela ${chamberLabel}`}
            value={importForm.subtitle}
            onChange={(e) => setImportForm({ ...importForm, subtitle: e.target.value })}
          />

          <div className="rounded-lg border border-dashed border-line bg-paper p-3 space-y-1.5">
            <label className="font-semibold block text-ink">
              Arquivo PDF ou TXT Oficial (opcional se colar o texto abaixo)
            </label>
            <input
              type="file"
              accept=".pdf,.txt,application/pdf,text/plain"
              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-muted file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-line file:bg-surface file:text-xs file:font-semibold file:text-ink cursor-pointer"
            />
            {importFile && (
              <div className="text-[11px] text-green font-semibold">
                Arquivo selecionado: {importFile.name} ({Math.round(importFile.size / 1024)} KB)
              </div>
            )}
          </div>

          <div>
            <label className="font-semibold block mb-1">
              Texto Estruturado (opcional se enviou PDF — ou cole para indexação imediata)
            </label>
            <Textarea
              rows={7}
              placeholder={"TÍTULO I - DISPOSIÇÕES PRELIMINARES\nArt. 1º O Município de ... é ente autônomo.\nCAPÍTULO II - DA MESA DIRETORA\nArt. 14. A Mesa Diretora compõe-se de..."}
              value={importForm.rawText}
              onChange={(e) => setImportForm({ ...importForm, rawText: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setImportModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={importingNorm}>
              {importingNorm ? "Processando e Indexando..." : "Importar & Consolidar Norma"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Editar Metadados da Norma Viva */}
      <Modal
        isOpen={editDocModalOpen}
        onClose={() => setEditDocModalOpen(false)}
        title="Editar Metadados do Documento Normativo"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!activeDoc) return;
            setError(null);
            const r = await updateNormDocumentMetadataAction(activeDoc.id, {
              normCode: editDocForm.normCode,
              normNumber: editDocForm.normNumber,
              normYear: Number(editDocForm.normYear) || activeDoc.norm_year,
              title: editDocForm.title,
              subtitle: editDocForm.subtitle,
              publicationDate: editDocForm.publicationDate || null,
            });
            if (!r.success) {
              setError(r.error || "Erro ao editar metadados da norma.");
              return;
            }
            setEditDocModalOpen(false);
            setSuccess("Metadados da norma atualizados!");
            await loadDocuments();
            await loadTree(activeDoc.id);
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Select
              label="Código"
              value={editDocForm.normCode}
              onChange={(e) => setEditDocForm({ ...editDocForm, normCode: e.target.value as NormCode })}
              options={[
                { value: "LOM", label: "LOM (Lei Orgânica)" },
                { value: "RI", label: "RI (Regimento Interno)" },
                { value: "LEI", label: "Lei Ordinária" },
                { value: "LC", label: "Lei Complementar" },
                { value: "RES", label: "Resolução" },
                { value: "DL", label: "Decreto Legislativo" },
                { value: "OTHER", label: "Outra Norma" },
              ]}
            />
            <Input
              label="Número"
              value={editDocForm.normNumber}
              onChange={(e) => setEditDocForm({ ...editDocForm, normNumber: e.target.value })}
            />
            <Input
              label="Ano"
              type="number"
              value={editDocForm.normYear}
              onChange={(e) => setEditDocForm({ ...editDocForm, normYear: e.target.value })}
            />
          </div>
          <Input
            label="Título Oficial *"
            value={editDocForm.title}
            onChange={(e) => setEditDocForm({ ...editDocForm, title: e.target.value })}
            required
          />
          <Input
            label="Subtítulo / Ementa"
            value={editDocForm.subtitle}
            onChange={(e) => setEditDocForm({ ...editDocForm, subtitle: e.target.value })}
          />
          <Input
            label="Data de Publicação"
            type="date"
            value={editDocForm.publicationDate}
            onChange={(e) => setEditDocForm({ ...editDocForm, publicationDate: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditDocModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Salvar Metadados
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Adicionar ou Editar Título / Capítulo / Seção */}
      <Modal
        isOpen={structModalOpen}
        onClose={() => setStructModalOpen(false)}
        title={structForm.nodeId ? "Editar Bloco Estrutural" : "Adicionar Título, Capítulo ou Seção"}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!activeDocId) return;
            setError(null);
            const r = await upsertNormStructureNodeAction({
              normDocumentId: activeDocId,
              nodeId: structForm.nodeId || null,
              parentId: structForm.parentId || null,
              nodeType: structForm.nodeType,
              codeLabel: structForm.codeLabel,
              heading: structForm.heading,
            });
            if (!r.success) {
              setError(r.error || "Erro ao salvar estrutura normativa.");
              return;
            }
            setStructModalOpen(false);
            setSuccess("Estrutura normativa atualizada!");
            await loadTree(activeDocId);
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Select
              label="Tipo de Bloco *"
              value={structForm.nodeType}
              onChange={(e) =>
                setStructForm({
                  ...structForm,
                  nodeType: e.target.value as Exclude<
                    NormNodeType,
                    "artigo" | "paragrafo" | "inciso" | "alinea"
                  >,
                })
              }
              options={[
                { value: "titulo", label: "Título" },
                { value: "capitulo", label: "Capítulo" },
                { value: "secao", label: "Seção" },
              ]}
            />
            <Select
              label="Bloco Superior (Opcional)"
              value={structForm.parentId}
              onChange={(e) => setStructForm({ ...structForm, parentId: e.target.value })}
            >
              <option value="">Raiz da Norma</option>
              {structuralNodes
                .filter((sn) => sn.id !== structForm.nodeId)
                .map((sn) => (
                  <option key={sn.id} value={sn.id}>
                    {sn.code_label} — {sn.heading}
                  </option>
                ))}
            </Select>
          </div>
          <Input
            label="Identificador / Código *"
            placeholder="Ex.: CAPÍTULO III"
            value={structForm.codeLabel}
            onChange={(e) => setStructForm({ ...structForm, codeLabel: e.target.value })}
            required
          />
          <Input
            label="Título / Epígrafe *"
            placeholder="Ex.: DA MESA DIRETORA E SUAS ATRIBUIÇÕES"
            value={structForm.heading}
            onChange={(e) => setStructForm({ ...structForm, heading: e.target.value })}
            required
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setStructModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Salvar Estrutura
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}

export default function NormasPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs text-muted">Carregando Lei Orgânica e Regimento Interno...</div>
      }
    >
      <NormasVivasContent />
    </Suspense>
  );
}
