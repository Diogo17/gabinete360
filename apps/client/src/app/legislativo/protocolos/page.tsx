"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { createClient } from "../../../lib/supabase/client";
import {
  createDocumentProtocolAction,
  updateDocumentProtocolStatusAction,
  updateDocumentProtocolAction,
  deleteDocumentProtocolAction,
} from "../../../lib/actions/cabinet-management";
import {
  Card,
  CardContent,
  Badge,
  Button,
  FilterChip,
  Input,
  Modal,
  Textarea,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import { FileCheck2, Plus, Clock, Edit2, Trash2, Search } from "lucide-react";

type ProtocolStatus = "pending" | "submitted" | "confirmed" | "returned" | "archived";
type DeadlineType = "legal" | "regimental" | "administrative" | "internal" | "estimated";

interface ProtocolRow {
  id: string;
  document_id: string;
  recipient_id: string | null;
  protocol_number: string | null;
  channel: string;
  status: ProtocolStatus;
  deadline_type: DeadlineType | null;
  deadline_at: string | null;
  notes?: string | null;
  created_at: string;
}

interface DocumentOption {
  id: string;
  number: string;
  title: string;
}

interface RecipientOption {
  id: string;
  name: string;
  institution: string;
}

const STATUS_LABELS: Record<ProtocolStatus, string> = {
  pending: "Aguardando Envio",
  submitted: "Protocolado",
  confirmed: "Recebimento Confirmado",
  returned: "Devolvido / Exigência",
  archived: "Arquivado",
};

const STATUS_BADGE: Record<ProtocolStatus, "neutral" | "blue" | "green" | "amber"> = {
  pending: "neutral",
  submitted: "blue",
  confirmed: "green",
  returned: "amber",
  archived: "neutral",
};

const DEADLINE_LABELS: Record<DeadlineType, string> = {
  legal: "Prazo Legal",
  regimental: "Prazo Regimental",
  administrative: "Prazo Administrativo",
  internal: "Prazo Interno",
  estimated: "Prazo Estimado",
};

export default function ProtocolosPage() {
  const { organization, role, isLeadership, canManageChamber, isLoading: isOrgLoading } = useOrganization();
  const isLeader = isLeadership || canManageChamber || role === "legislative_clerk";
  const [protocols, setProtocols] = useState<ProtocolRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalProtocols, setTotalProtocols] = useState(0);
  const PROTOCOL_PAGE_SIZE = 20;
  const [documents, setDocuments] = useState<DocumentOption[]>([]);
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | ProtocolStatus>("all");

  // Edit Form
  const [editingProtocol, setEditingProtocol] = useState<ProtocolRow | null>(null);
  const [editProtoNum, setEditProtoNum] = useState("");
  const [editChannel, setEditChannel] = useState("");
  const [editStatus, setEditStatus] = useState<ProtocolStatus>("submitted");
  const [editDeadlineType, setEditDeadlineType] = useState<DeadlineType>("regimental");
  const [editDeadlineAt, setEditDeadlineAt] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editDocId, setEditDocId] = useState("");
  const [editRecId, setEditRecId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ProtocolRow | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const [documentId, setDocumentId] = useState("");
  const [recipientId, setRecipientId] = useState("");
  const [protocolNumber, setProtocolNumber] = useState("");
  const [channel, setChannel] = useState("Sistema Legislativo (SAPL)");
  const [status, setStatus] = useState<ProtocolStatus>("submitted");
  const [deadlineType, setDeadlineType] = useState<DeadlineType>("regimental");
  const [deadlineAt, setDeadlineAt] = useState("");

  const loadData = useCallback(async () => {
    if (isOrgLoading) return;
    if (!organization?.id) {
      setProtocols([]);
      setDocuments([]);
      setRecipients([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    const supabase = createClient();
    const from = (page - 1) * PROTOCOL_PAGE_SIZE;
    const to = from + PROTOCOL_PAGE_SIZE - 1;

    const [protoRes, docsRes, recRes] = await Promise.all([
      supabase
        .from("document_protocols")
        .select("*", { count: "exact" })
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .range(from, to),
      supabase
        .from("legislative_items")
        .select("id, number, title")
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("smart_recipients")
        .select("id, name, institution")
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .order("name", { ascending: true }),
    ]);

    if (protoRes.error) {
      setLoadError(protoRes.error.message || "Falha ao carregar protocolos legislativos.");
      setLoading(false);
      return;
    }

    const docList = (docsRes.data ?? []) as DocumentOption[];
    setTotalProtocols(protoRes.count ?? (protoRes.data?.length ?? 0));
    setProtocols((protoRes.data ?? []) as ProtocolRow[]);
    setDocuments(docList);
    setRecipients((recRes.data ?? []) as RecipientOption[]);
    setDocumentId((prev) => prev || docList[0]?.id || "");
    setLoading(false);
  }, [organization?.id, isOrgLoading, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const docMap = new Map(documents.map((d) => [d.id, d]));
  const recMap = new Map(recipients.map((r) => [r.id, r]));

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!organization?.id) {
      setFormError("Gabinete ativo não identificado.");
      return;
    }
    if (!documentId) {
      setFormError("Selecione ou crie uma propositura em Produção Legislativa antes de protocolar.");
      return;
    }

    setSaving(true);
    try {
      const res = await createDocumentProtocolAction(organization.id, {
        documentId,
        recipientId: recipientId || null,
        protocolNumber,
        channel,
        status,
        deadlineType,
        deadlineAt: deadlineAt || null,
      });

      if (!res.success || !res.data) {
        setFormError(res.error || "Não foi possível registrar o protocolo.");
        return;
      }

      setProtocols((prev) => [res.data as ProtocolRow, ...prev]);
      setProtocolNumber("");
      setDeadlineAt("");
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(item: ProtocolRow, nextStatus: ProtocolStatus) {
    if (!organization?.id) return;
    setFormError(null);
    setBusyId(item.id);
    try {
      const res = await updateDocumentProtocolStatusAction(
        organization.id,
        item.id,
        nextStatus
      );
      if (!res.success || !res.data) {
        setFormError(res.error || "Não foi possível atualizar o status.");
        return;
      }
      setProtocols((prev) =>
        prev.map((row) => (row.id === item.id ? (res.data as ProtocolRow) : row))
      );
    } finally {
      setBusyId(null);
    }
  }

  function openEditProtocol(item: ProtocolRow) {
    setEditError(null);
    setEditingProtocol(item);
    setEditDocId(item.document_id || "");
    setEditRecId(item.recipient_id || "");
    setEditProtoNum(item.protocol_number || "");
    setEditChannel(item.channel || "Sistema Legislativo (SAPL)");
    setEditStatus(item.status);
    setEditDeadlineType(item.deadline_type || "regimental");
    setEditDeadlineAt(item.deadline_at ? String(item.deadline_at).slice(0, 10) : "");
    setEditNotes(item.notes || "");
  }

  async function handleSaveEditProtocol(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProtocol || !organization?.id) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await updateDocumentProtocolAction(organization.id, editingProtocol.id, {
        documentId: editDocId || undefined,
        recipientId: editRecId || null,
        protocolNumber: editProtoNum,
        channel: editChannel,
        status: editStatus,
        deadlineType: editDeadlineType,
        deadlineAt: editDeadlineAt || null,
        notes: editNotes || undefined,
      });
      if (!res.success || !res.data) {
        setEditError(res.error || "Não foi possível atualizar o protocolo.");
        return;
      }
      setProtocols((prev) =>
        prev.map((row) => (row.id === editingProtocol.id ? (res.data as ProtocolRow) : row))
      );
      setEditingProtocol(null);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDeleteProtocol(e: React.FormEvent) {
    e.preventDefault();
    if (!organization?.id || !isLeader || !deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      const res = await deleteDocumentProtocolAction(organization.id, deleteTarget.id, deleteReason);
      if (!res.success) {
        setFormError(res.error || "Não foi possível remover o protocolo.");
        return;
      }
      setProtocols((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      setDeleteTarget(null);
      setDeleteReason("");
    } finally {
      setBusyId(null);
    }
  }

  const filteredProtocols = protocols.filter((item) => {
    const matchStatus = statusFilter === "all" || item.status === statusFilter;
    const q = search.trim().toLowerCase();
    if (!q) return matchStatus;
    const doc = docMap.get(item.document_id);
    const rec = item.recipient_id ? recMap.get(item.recipient_id) : undefined;
    const matchText =
      (item.protocol_number || "").toLowerCase().includes(q) ||
      item.channel.toLowerCase().includes(q) ||
      (doc?.title || "").toLowerCase().includes(q) ||
      (doc?.number || "").toLowerCase().includes(q) ||
      (rec?.name || "").toLowerCase().includes(q);
    return matchStatus && matchText;
  });

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atuação Legislativa", href: "/legislativo" },
        { label: "Protocolos e Prazos", current: true },
      ]}
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 shrink-0" />
          <span>
            <strong>Rastreamento de Protocolos e Prazos</strong> — Vínculo formal entre proposituras, destinatários oficiais, números de protocolo e vencimentos.
          </span>
        </div>

        <Card>
          <CardContent className="p-4">
            <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold block mb-1">Propositura / Documento *</label>
                <Select
                  value={documentId}
                  onChange={(e) => setDocumentId(e.target.value)}
                  options={
                    documents.length === 0
                      ? [{ value: "", label: "Nenhuma propositura cadastrada ainda" }]
                      : documents.map((doc) => ({
                          value: doc.id,
                          label: `${doc.number} — ${doc.title.slice(0, 55)}`,
                        }))
                  }
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Destinatário Oficial (opcional)</label>
                <Select
                  value={recipientId}
                  onChange={(e) => setRecipientId(e.target.value)}
                  options={[
                    { value: "", label: "Sem destinatário vinculado" },
                    ...recipients.map((r) => ({
                      value: r.id,
                      label: `${r.name} (${r.institution})`,
                    })),
                  ]}
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Número do Protocolo *</label>
                <Input
                  placeholder="Ex.: PROT-2026-0412"
                  value={protocolNumber}
                  onChange={(e) => setProtocolNumber(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Canal de Envio *</label>
                <Input
                  placeholder="Sistema Legislativo (SAPL)"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Natureza do Prazo</label>
                <Select
                  value={deadlineType}
                  onChange={(e) => setDeadlineType(e.target.value as DeadlineType)}
                  options={[
                    { value: "legal", label: "Prazo Legal" },
                    { value: "regimental", label: "Prazo Regimental" },
                    { value: "administrative", label: "Prazo Administrativo" },
                    { value: "internal", label: "Prazo Interno" },
                    { value: "estimated", label: "Prazo Estimado" },
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Status Inicial</label>
                  <Select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ProtocolStatus)}
                    options={[
                      { value: "pending", label: "Aguardando Envio" },
                      { value: "submitted", label: "Protocolado" },
                      { value: "confirmed", label: "Confirmado" },
                    ]}
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Vencimento</label>
                  <Input
                    type="date"
                    value={deadlineAt}
                    onChange={(e) => setDeadlineAt(e.target.value)}
                  />
                </div>
              </div>

              {formError && (
                <div className="sm:col-span-2 p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
                  {formError}
                </div>
              )}

              <div className="sm:col-span-2 flex items-center justify-between gap-2 pt-1">
                {documents.length === 0 ? (
                  <Link href="/legislativo" className="text-green font-semibold underline">
                    Cadastre uma propositura em Atuação Legislativa primeiro →
                  </Link>
                ) : (
                  <span />
                )}
                <Button type="submit" variant="primary" size="sm" disabled={saving || documents.length === 0}>
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {saving ? "Registrando..." : "Registrar Protocolo"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {!loading && !loadError && protocols.length > 0 && (
          <Card>
            <CardContent className="p-3 space-y-2.5">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
                <input
                  type="text"
                  placeholder="Filtrar por nº de protocolo, propositura, órgão ou canal..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-white focus:outline-none focus:ring-1 focus:ring-green"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <FilterChip label={`Todos (${protocols.length})`} active={statusFilter === "all"} onClick={() => setStatusFilter("all")} />
                <FilterChip label="Aguardando" active={statusFilter === "pending"} onClick={() => setStatusFilter("pending")} />
                <FilterChip label="Protocolado" active={statusFilter === "submitted"} onClick={() => setStatusFilter("submitted")} />
                <FilterChip label="Confirmado" active={statusFilter === "confirmed"} onClick={() => setStatusFilter("confirmed")} />
                <FilterChip label="Devolvido" active={statusFilter === "returned"} onClick={() => setStatusFilter("returned")} />
                <FilterChip label="Arquivado" active={statusFilter === "archived"} onClick={() => setStatusFilter("archived")} />
              </div>
            </CardContent>
          </Card>
        )}

        {loading ? (
          <div className="space-y-3">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        ) : loadError ? (
          <ErrorState
            title="Erro ao carregar protocolos"
            message={loadError}
            retryLabel="Tentar novamente"
            onRetry={loadData}
          />
        ) : filteredProtocols.length === 0 ? (
          <EmptyState
            title="Nenhum protocolo encontrado"
            description="Registre envios e recibos das proposituras do mandato para acompanhar prazos regimentais e respostas."
          />
        ) : (
          <>
          <div className="space-y-3">
            {filteredProtocols.map((item) => {
              const doc = docMap.get(item.document_id);
              const rec = item.recipient_id ? recMap.get(item.recipient_id) : undefined;
              return (
                <Card key={item.id}>
                  <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-ink bg-paper px-2 py-0.5 rounded border border-line">
                          #{item.protocol_number || "S/N"}
                        </span>
                        <Badge variant={STATUS_BADGE[item.status]}>
                          {STATUS_LABELS[item.status]}
                        </Badge>
                        {item.deadline_type && (
                          <Badge variant="neutral">
                            {DEADLINE_LABELS[item.deadline_type]}
                          </Badge>
                        )}
                      </div>
                      <div className="font-semibold text-sm text-ink">
                        {doc ? `${doc.number} — ${doc.title}` : "Propositura vinculada"}
                      </div>
                      <div className="text-muted flex flex-wrap items-center gap-2">
                        <span>Canal: {item.channel}</span>
                        {rec && <span>· Destinatário: {rec.name} ({rec.institution})</span>}
                        {item.deadline_at && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> Vencimento:{" "}
                            {new Date(item.deadline_at).toLocaleDateString("pt-BR")}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 self-end sm:self-center">
                      <select
                        aria-label={`Atualizar status do protocolo ${item.protocol_number}`}
                        value={item.status}
                        disabled={busyId === item.id}
                        onChange={(e) =>
                          handleStatusChange(item, e.target.value as ProtocolStatus)
                        }
                        className="appearance-none text-xs border border-line rounded px-2.5 py-1 bg-paper text-ink cursor-pointer"
                      >
                        <option value="pending">Aguardando Envio</option>
                        <option value="submitted">Protocolado</option>
                        <option value="confirmed">Recebimento Confirmado</option>
                        <option value="returned">Devolvido / Exigência</option>
                        <option value="archived">Arquivado</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => openEditProtocol(item)}
                        className="p-1.5 rounded border border-line bg-paper text-muted hover:text-green cursor-pointer"
                        title="Editar protocolo e observações"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      {isLeader && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => {
                            setDeleteTarget(item);
                            setDeleteReason("");
                          }}
                          className="p-1.5 rounded border border-line bg-paper text-muted hover:text-red-700 cursor-pointer"
                          title="Excluir protocolo"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {totalProtocols > PROTOCOL_PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted">
              <span>
                Página {page} de {Math.max(1, Math.ceil(totalProtocols / PROTOCOL_PAGE_SIZE))} ({totalProtocols} protocolos)
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Anterior
                </Button>
                <Button variant="outline" size="sm" disabled={page >= Math.ceil(totalProtocols / PROTOCOL_PAGE_SIZE)} onClick={() => setPage((p) => p + 1)}>
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </>
        )}
      </div>

      {/* Modal Editar Protocolo */}
      <Modal
        isOpen={!!editingProtocol}
        onClose={() => setEditingProtocol(null)}
        title={`Editar Protocolo #${editingProtocol?.protocol_number ?? "S/N"}`}
      >
        <form onSubmit={handleSaveEditProtocol} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{editError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Propositura Vinculada</label>
              <Select value={editDocId} onChange={(e) => setEditDocId(e.target.value)}>
                {documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.number} — {doc.title}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Destinatário Institucional</label>
              <Select value={editRecId} onChange={(e) => setEditRecId(e.target.value)}>
                <option value="">Sem destinatário específico</option>
                {recipients.map((rec) => (
                  <option key={rec.id} value={rec.id}>
                    {rec.name} ({rec.institution})
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Número do Protocolo *</label>
              <Input value={editProtoNum} onChange={(e) => setEditProtoNum(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Canal de Envio *</label>
              <Input value={editChannel} onChange={(e) => setEditChannel(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Situação</label>
              <Select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as ProtocolStatus)}
                options={[
                  { value: "pending", label: "Aguardando Envio" },
                  { value: "submitted", label: "Protocolado" },
                  { value: "confirmed", label: "Recebimento Confirmado" },
                  { value: "returned", label: "Devolvido / Exigência" },
                  { value: "archived", label: "Arquivado" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Natureza do Prazo</label>
              <Select
                value={editDeadlineType}
                onChange={(e) => setEditDeadlineType(e.target.value as DeadlineType)}
                options={[
                  { value: "legal", label: "Prazo Legal" },
                  { value: "regimental", label: "Prazo Regimental" },
                  { value: "administrative", label: "Prazo Administrativo" },
                  { value: "internal", label: "Prazo Interno" },
                  { value: "estimated", label: "Prazo Estimado" },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Data de Vencimento</label>
            <Input type="date" value={editDeadlineAt} onChange={(e) => setEditDeadlineAt(e.target.value)} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Anotações / Despacho de Recebimento</label>
            <Textarea rows={3} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} placeholder="Observações sobre o protocolo..." />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingProtocol(null)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={savingEdit}>
              {savingEdit ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Confirmar Remoção de Protocolo */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={`Arquivar Protocolo #${deleteTarget?.protocol_number ?? "S/N"}`}
        description="O protocolo será movido para a Lixeira preservando auditoria em Histórico & Memória."
      >
        <form onSubmit={handleConfirmDeleteProtocol} className="space-y-3 text-xs">
          <Input
            label="Motivo (opcional)"
            placeholder="Ex.: Protocolo cancelado ou retificado no sistema destino"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setDeleteTarget(null)}>
              Voltar
            </Button>
            <Button variant="danger" type="submit" disabled={Boolean(busyId)}>
              Mover para Lixeira
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
