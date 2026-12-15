"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { createClient } from "../../../lib/supabase/client";
import {
  createDocumentProtocolAction,
  updateDocumentProtocolStatusAction,
} from "../../../lib/actions/cabinet-management";
import {
  Card,
  CardContent,
  Badge,
  Button,
  Input,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import { FileCheck2, Plus, Clock } from "lucide-react";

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
  const { organization, isLoading: isOrgLoading } = useOrganization();
  const [protocols, setProtocols] = useState<ProtocolRow[]>([]);
  const [documents, setDocuments] = useState<DocumentOption[]>([]);
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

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

    const [protoRes, docsRes, recRes] = await Promise.all([
      supabase
        .from("document_protocols")
        .select("*")
        .eq("organization_id", organization.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("legislative_items")
        .select("id, number, title")
        .eq("organization_id", organization.id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("smart_recipients")
        .select("id, name, institution")
        .eq("organization_id", organization.id)
        .order("name", { ascending: true }),
    ]);

    if (protoRes.error) {
      setLoadError(protoRes.error.message || "Falha ao carregar protocolos legislativos.");
      setLoading(false);
      return;
    }

    const docList = (docsRes.data ?? []) as DocumentOption[];
    setProtocols((protoRes.data ?? []) as ProtocolRow[]);
    setDocuments(docList);
    setRecipients((recRes.data ?? []) as RecipientOption[]);
    if (!documentId && docList[0]?.id) {
      setDocumentId(docList[0].id);
    }
    setLoading(false);
  }, [organization?.id, isOrgLoading, documentId]);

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
        ) : protocols.length === 0 ? (
          <EmptyState
            title="Nenhum protocolo registrado"
            description="Registre envios e recibos das proposituras do mandato para acompanhar prazos regimentais e respostas."
          />
        ) : (
          <div className="space-y-3">
            {protocols.map((item) => {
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

                    <select
                      aria-label={`Atualizar status do protocolo ${item.protocol_number}`}
                      value={item.status}
                      disabled={busyId === item.id}
                      onChange={(e) =>
                        handleStatusChange(item, e.target.value as ProtocolStatus)
                      }
                      className="appearance-none text-xs border border-line rounded px-2.5 py-1 bg-paper text-ink self-end sm:self-center cursor-pointer"
                    >
                      <option value="pending">Aguardando Envio</option>
                      <option value="submitted">Protocolado</option>
                      <option value="confirmed">Recebimento Confirmado</option>
                      <option value="returned">Devolvido / Exigência</option>
                      <option value="archived">Arquivado</option>
                    </select>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </ClientShell>
  );
}
