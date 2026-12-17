"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { createClient } from "../../../lib/supabase/client";
import { safeHttpUrl } from "../../../lib/security/sanitize";
import {
  createSmartRecipientAction,
  updateSmartRecipientAction,
  deleteSmartRecipientAction,
} from "../../../lib/actions/cabinet-management";
import {
  Card,
  CardContent,
  Badge,
  Button,
  Input,
  Modal,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import { Building2, ExternalLink, Plus, Trash2, Edit2, Search } from "lucide-react";

interface SmartRecipientRow {
  id: string;
  name: string;
  role_title: string;
  institution: string;
  email: string | null;
  protocol_channel: string | null;
  accepted_signature_level: string | null;
  official_source_url: string | null;
  created_at: string;
}

const SIGNATURE_LEVEL_LABELS: Record<string, string> = {
  none: "Sem exigência eletrônica",
  simple: "Assinatura Simples",
  advanced_native: "Assinatura Avançada Nativa",
  qualified_icp_brasil: "Qualificada (ICP-Brasil)",
  govbr_advanced: "Gov.br Avançada",
};

const CHANNEL_LABELS: Record<string, string> = {
  protocolo_eletronico: "Protocolo Eletrônico",
  email_oficial: "E-mail Institucional",
  balcao_fisico: "Entrega Física / Balcão",
  sapl: "SAPL / Sistema Legislativo",
};

export default function DestinatariosPage() {
  const { organization, role, isLeadership, canManageChamber, isLoading: isOrgLoading } = useOrganization();
  const isLeader = isLeadership || canManageChamber || role === "legislative_clerk";

  const [recipients, setRecipients] = useState<SmartRecipientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Edit Form
  const [editingRecipient, setEditingRecipient] = useState<SmartRecipientRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editRoleTitle, setEditRoleTitle] = useState("");
  const [editInstitution, setEditInstitution] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editProtocolChannel, setEditProtocolChannel] = useState("protocolo_eletronico");
  const [editSignatureLevel, setEditSignatureLevel] = useState("advanced_native");
  const [editOfficialUrl, setEditOfficialUrl] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [institution, setInstitution] = useState("");
  const [email, setEmail] = useState("");
  const [protocolChannel, setProtocolChannel] = useState("protocolo_eletronico");
  const [acceptedSignatureLevel, setAcceptedSignatureLevel] = useState("advanced_native");
  const [officialSourceUrl, setOfficialSourceUrl] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<SmartRecipientRow | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const loadRecipients = useCallback(async () => {
    if (isOrgLoading) return;
    if (!organization?.id) {
      setRecipients([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("smart_recipients")
      .select("*")
      .eq("organization_id", organization.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    if (error) {
      setLoadError(error.message || "Falha ao carregar diretório de destinatários.");
      setLoading(false);
      return;
    }

    setRecipients((data ?? []) as SmartRecipientRow[]);
    setLoading(false);
  }, [organization?.id, isOrgLoading]);

  useEffect(() => {
    void loadRecipients();
  }, [loadRecipients]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!organization?.id) {
      setFormError("Gabinete ativo não identificado.");
      return;
    }

    setSaving(true);
    try {
      const res = await createSmartRecipientAction(organization.id, {
        name,
        roleTitle,
        institution,
        email,
        protocolChannel,
        acceptedSignatureLevel: acceptedSignatureLevel as any,
        officialSourceUrl,
      });

      if (!res.success || !res.data) {
        setFormError(res.error || "Não foi possível salvar o destinatário.");
        return;
      }

      setRecipients((prev) => [res.data as SmartRecipientRow, ...prev]);
      setName("");
      setRoleTitle("");
      setInstitution("");
      setEmail("");
      setProtocolChannel("protocolo_eletronico");
      setAcceptedSignatureLevel("advanced_native");
      setOfficialSourceUrl("");
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!organization?.id || !deleteTarget) return;
    const res = await deleteSmartRecipientAction(organization.id, deleteTarget.id, deleteReason);
    if (!res.success) {
      setFormError(res.error || "Não foi possível arquivar/remover o destinatário.");
      return;
    }
    setRecipients((prev) => prev.filter((item) => item.id !== deleteTarget.id));
    setDeleteTarget(null);
    setDeleteReason("");
  }

  function openEdit(r: SmartRecipientRow) {
    setEditError(null);
    setEditingRecipient(r);
    setEditName(r.name);
    setEditRoleTitle(r.role_title);
    setEditInstitution(r.institution);
    setEditEmail(r.email || "");
    setEditProtocolChannel(r.protocol_channel || "protocolo_eletronico");
    setEditSignatureLevel(r.accepted_signature_level || "advanced_native");
    setEditOfficialUrl(r.official_source_url || "");
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingRecipient || !organization?.id) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await updateSmartRecipientAction(organization.id, editingRecipient.id, {
        name: editName,
        roleTitle: editRoleTitle,
        institution: editInstitution,
        email: editEmail,
        protocolChannel: editProtocolChannel,
        acceptedSignatureLevel: editSignatureLevel as any,
        officialSourceUrl: editOfficialUrl,
      });
      if (!res.success || !res.data) {
        setEditError(res.error || "Não foi possível salvar as alterações.");
        return;
      }
      setRecipients((prev) =>
        prev.map((item) => (item.id === editingRecipient.id ? (res.data as SmartRecipientRow) : item))
      );
      setEditingRecipient(null);
    } finally {
      setSavingEdit(false);
    }
  }

  const filteredRecipients = recipients.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.name.toLowerCase().includes(q) ||
      r.role_title.toLowerCase().includes(q) ||
      r.institution.toLowerCase().includes(q) ||
      (r.email || "").toLowerCase().includes(q)
    );
  });

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atuação Legislativa", href: "/legislativo" },
        { label: "Destinatários Oficiais", current: true },
      ]}
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center gap-2">
          <Building2 className="h-4 w-4 shrink-0" />
          <span>
            <strong>Diretório Inteligente de Destinatários</strong> — Cadastro de órgãos, secretarias e autoridades com canal oficial de protocolo e nível de assinatura aceito.
          </span>
        </div>

        {isLeader ? (
          <Card>
            <CardContent className="p-4">
              <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold block mb-1">Nome do destinatário *</label>
                <Input
                  placeholder="Nome do destinatário"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Cargo / Função *</label>
                <Input
                  placeholder="Cargo / Função"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Órgão / Instituição *</label>
                <Input
                  placeholder="Órgão / Instituição"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">E-mail institucional</label>
                <Input
                  type="email"
                  placeholder="protocolo@orgao.gov.br"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Canal de protocolo</label>
                <Select
                  value={protocolChannel}
                  onChange={(e) => setProtocolChannel(e.target.value)}
                  options={[
                    { value: "protocolo_eletronico", label: "Protocolo Eletrônico" },
                    { value: "sapl", label: "SAPL / Sistema Legislativo" },
                    { value: "email_oficial", label: "E-mail Institucional" },
                    { value: "balcao_fisico", label: "Entrega Física / Balcão" },
                  ]}
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Nível de assinatura aceito</label>
                <Select
                  value={acceptedSignatureLevel}
                  onChange={(e) => setAcceptedSignatureLevel(e.target.value)}
                  options={[
                    { value: "simple", label: "Assinatura Simples" },
                    { value: "advanced_native", label: "Assinatura Avançada Nativa" },
                    { value: "qualified_icp_brasil", label: "Qualificada (ICP-Brasil)" },
                    { value: "govbr_advanced", label: "Gov.br Avançada" },
                  ]}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-semibold block mb-1">URL da fonte oficial (regra de aceitação)</label>
                <Input
                  type="url"
                  placeholder="https://..."
                  value={officialSourceUrl}
                  onChange={(e) => setOfficialSourceUrl(e.target.value)}
                />
              </div>

              {formError && (
                <div className="sm:col-span-2 p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
                  {formError}
                </div>
              )}

              <div className="sm:col-span-2 flex justify-end">
                <Button type="submit" variant="primary" size="sm" disabled={saving}>
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {saving ? "Salvando..." : "Adicionar Destinatário"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
        ) : (
          <div className="p-3 rounded-lg border border-line bg-paper text-xs text-muted">
            Somente o titular do mandato ou a chefia de gabinete podem cadastrar ou remover destinatários oficiais.
          </div>
        )}

        {!loading && !loadError && recipients.length > 0 && (
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <input
              type="text"
              placeholder="Buscar destinatário por nome, cargo, secretaria ou e-mail..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-white focus:outline-none focus:ring-1 focus:ring-green"
            />
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        ) : loadError ? (
          <ErrorState
            title="Erro ao carregar destinatários"
            message={loadError}
            retryLabel="Tentar novamente"
            onRetry={loadRecipients}
          />
        ) : filteredRecipients.length === 0 ? (
          <EmptyState
            title="Nenhum destinatário encontrado"
            description="Adicione secretarias municipais, autarquias ou órgãos do Executivo para vincular protocolos e assinaturas."
          />
        ) : (
          <div className="space-y-3">
            {filteredRecipients.map((r) => {
              const safeUrl = r.official_source_url ? safeHttpUrl(r.official_source_url) : null;
              return (
                <Card key={r.id}>
                  <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="font-semibold text-sm text-ink">
                        {r.name} — <span className="text-muted font-normal">{r.role_title}</span>
                      </div>
                      <div className="text-muted flex flex-wrap items-center gap-2">
                        <span>{r.institution}</span>
                        {r.email && <span className="font-mono">· {r.email}</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <Badge variant="neutral">
                          {CHANNEL_LABELS[r.protocol_channel || ""] || r.protocol_channel || "Protocolo"}
                        </Badge>
                        <Badge variant="blue">
                          {SIGNATURE_LEVEL_LABELS[r.accepted_signature_level || ""] ||
                            r.accepted_signature_level}
                        </Badge>
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-green font-semibold hover:underline ml-1"
                          >
                            Fonte oficial <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                    {isLeader && (
                      <div className="flex items-center gap-1 self-end sm:self-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(r)}
                          className="text-ink hover:text-green"
                        >
                          <Edit2 className="h-3.5 w-3.5 mr-1" /> Editar
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDeleteTarget(r);
                            setDeleteReason("");
                          }}
                          className="text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1" /> Remover
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Editar Destinatário */}
      <Modal
        isOpen={!!editingRecipient}
        onClose={() => setEditingRecipient(null)}
        title={`Editar Destinatário — ${editingRecipient?.name ?? ""}`}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{editError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Nome do destinatário *</label>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Cargo / Função *</label>
              <Input value={editRoleTitle} onChange={(e) => setEditRoleTitle(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Órgão / Instituição *</label>
              <Input value={editInstitution} onChange={(e) => setEditInstitution(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">E-mail institucional</label>
              <Input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Canal de protocolo</label>
              <Select
                value={editProtocolChannel}
                onChange={(e) => setEditProtocolChannel(e.target.value)}
                options={[
                  { value: "protocolo_eletronico", label: "Protocolo Eletrônico" },
                  { value: "sapl", label: "SAPL / Sistema Legislativo" },
                  { value: "email_oficial", label: "E-mail Institucional" },
                  { value: "balcao_fisico", label: "Entrega Física / Balcão" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Assinatura aceita</label>
              <Select
                value={editSignatureLevel}
                onChange={(e) => setEditSignatureLevel(e.target.value)}
                options={[
                  { value: "simple", label: "Assinatura Simples" },
                  { value: "advanced_native", label: "Assinatura Avançada Nativa" },
                  { value: "qualified_icp_brasil", label: "Qualificada (ICP-Brasil)" },
                  { value: "govbr_advanced", label: "Gov.br Avançada" },
                ]}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="font-semibold block mb-1">URL da fonte oficial</label>
              <Input type="url" value={editOfficialUrl} onChange={(e) => setEditOfficialUrl(e.target.value)} placeholder="https://..." />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingRecipient(null)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={savingEdit}>
              {savingEdit ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Confirmar Exclusão/Arquivamento de Destinatário */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={`Arquivar Destinatário — ${deleteTarget?.name ?? ""}`}
        description="O destinatário será movido para a Lixeira preservando protocolos históricos vinculados."
      >
        <form onSubmit={handleConfirmDelete} className="space-y-3 text-xs">
          <Input
            label="Motivo do arquivamento (opcional)"
            placeholder="Ex.: Órgão substituído ou e-mail desativado"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setDeleteTarget(null)}>
              Voltar
            </Button>
            <Button variant="danger" type="submit">
              Confirmar Remoção
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
