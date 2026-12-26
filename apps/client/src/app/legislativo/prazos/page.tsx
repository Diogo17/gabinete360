"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientShell } from "@/components/client-shell";
import { useOrganization } from "@/lib/tenant/context";
import { createClient } from "@/lib/supabase/client";
import {
  completeDeadlineAction,
  createManualDeadlineAction,
  extendDeadlineAction,
} from "@/lib/actions/cabinet-management";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  Select,
  Textarea,
} from "@gabinete360/ui";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle,
  Clock,
  Plus,
  Scale,
  Sparkles,
} from "lucide-react";

interface RegimentalRuleCard {
  ruleRef: string;
  title: string;
  deadlineLabel: string;
  description: string;
}

const DEFAULT_DEADLINE_RULES: RegimentalRuleCard[] = [
  {
    ruleRef: "Lei Orgânica · Regimento Interno",
    title: "Pedidos de Informação ao Prefeito e Secretários",
    deadlineLabel: "15 dias (padrão LOM)",
    description:
      "O Executivo deve prestar esclarecimentos e enviar documentos solicitados formalmente pela Câmara dentro do prazo fixado na Lei Orgânica Municipal.",
  },
  {
    ruleRef: "Comissões Permanentes",
    title: "Pareceres Técnicos e Regimento",
    deadlineLabel: "10d PL · 5d Requerimentos",
    description:
      "As Comissões Permanentes emitem parecer regimental observando a iniciativa privativa e prazos diferenciados para Lei Complementar.",
  },
  {
    ruleRef: "Processo Legislativo (CF Art. 66)",
    title: "Sanção, Veto do Executivo e Autógrafos",
    deadlineLabel: "15 dias úteis (Sanção/Veto)",
    description:
      "Após aprovação em Plenário e emissão do Autógrafo no Livro 4, o Executivo dispõe de 15 dias úteis para sanção ou veto fundamentado.",
  },
  {
    ruleRef: "Orçamento & LOA Municipal",
    title: "Emendas Individuais Impositivas",
    deadlineLabel: "Calendário LOA",
    description:
      "Acompanhamento de execução, impedimentos técnicos e prazos de remanejamento conforme a Lei Orgânica vigente na Casa.",
  },
];

interface TrackedDeadlineItem {
  id: string;
  recordId: string;
  source: "protocolo" | "emenda" | "autografo";
  amendmentField?: "execution" | "impediment";
  amendmentColumn?:
    | "executive_justification_deadline"
    | "reallocation_deadline"
    | "executive_pl_deadline"
    | "chamber_deliberation_deadline";
  code: string;
  title: string;
  deadlineType: string;
  deadlineAt: string;
  daysRemaining: number;
  status: string;
  href: string;
}

export default function PrazosRegimentaisPage() {
  const { organization } = useOrganization();
  const [items, setItems] = useState<TrackedDeadlineItem[]>([]);
  const [deadlineRules, setDeadlineRules] = useState<RegimentalRuleCard[]>(DEFAULT_DEADLINE_RULES);
  const [chamberGuideLabel, setChamberGuideLabel] = useState<string>("Câmara Municipal (LOM & Regimento Interno)");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    title: "",
    protocolNumber: "",
    deadlineType: "regimental" as "legal" | "regimental" | "administrative" | "internal" | "estimated",
    deadlineAt: "",
    notes: "",
  });

  const [extendTarget, setExtendTarget] = useState<TrackedDeadlineItem | null>(null);
  const [extendDate, setExtendDate] = useState("");
  const [extendReason, setExtendReason] = useState("");

  const loadDeadlines = useCallback(async () => {
    if (!organization?.id) return;
    const supabase = createClient();
    setLoading(true);
    setActionErr(null);

    const govRes = await supabase.rpc("get_chamber_governance_context", { p_org_id: organization.id });
    const gov = govRes.data as any;
    const chamberId = gov?.chamber?.id as string | undefined;

    const [protocolsRes, amendmentsRes, booksRes] = await Promise.all([
      supabase
        .from("document_protocols")
        .select("id, protocol_number, channel, status, deadline_at, deadline_type, notes, document_id")
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .not("deadline_at", "is", null)
        .not("status", "in", '("confirmed","archived")')
        .order("deadline_at", { ascending: true })
        .limit(120),
      supabase
        .from("parliamentary_amendments")
        .select(
          "id, amendment_number, title, status, executive_justification_deadline, reallocation_deadline, executive_pl_deadline, chamber_deliberation_deadline"
        )
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .not("status", "in", '("liquidada","cancelada")')
        .order("updated_at", { ascending: false })
        .limit(120),
      chamberId
        ? supabase
            .from("chamber_book_entries")
            .select("id, entry_number, entry_year, title, executive_deadline, status")
            .eq("chamber_organization_id", chamberId)
            .eq("book_code", "book_4_autografos_sancao")
            .eq("status", "signed")
            .is("deleted_at", null)
            .not("executive_deadline", "is", null)
            .order("executive_deadline", { ascending: true })
            .limit(80)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    if (gov?.chamber?.name) {
      const lom = gov?.governance_config?.lom_citation_label || "LOM";
      const ri = gov?.governance_config?.ri_citation_label || "RI";
      setChamberGuideLabel(`${gov.chamber.name} (${lom} & ${ri})`);
    }
    if (Array.isArray(gov?.governance_config?.deadline_rules) && gov.governance_config.deadline_rules.length > 0) {
      setDeadlineRules(
        gov.governance_config.deadline_rules.map((r: any) => ({
          ruleRef: String(r.basis || "Norma Local"),
          title: String(r.title || r.label || "Prazo Regimental"),
          deadlineLabel: `${r.days || 15} dias`,
          description: String(r.description || `Prazo parametrizado na configuração desta Câmara (${r.days || 15} dias).`),
        }))
      );
    } else {
      setDeadlineRules(DEFAULT_DEADLINE_RULES);
    }

    const todayMs = new Date().setHours(0, 0, 0, 0);
    const mapped: TrackedDeadlineItem[] = [];

    for (const p of protocolsRes.data ?? []) {
      if (!p.deadline_at) continue;
      const targetMs = new Date(p.deadline_at).setHours(0, 0, 0, 0);
      const daysRemaining = Math.round((targetMs - todayMs) / 86400000);
      mapped.push({
        id: `prot-${p.id}`,
        recordId: String(p.id),
        source: "protocolo",
        code: p.protocol_number || "Protocolo",
        title: p.notes || `Tramitação via ${p.channel || "protocolo"}`,
        deadlineType: p.deadline_type || "Prazo LOM/RI",
        deadlineAt: p.deadline_at,
        daysRemaining,
        status: p.status,
        href: "/legislativo/protocolos",
      });
    }

    for (const am of amendmentsRes.data ?? []) {
      const candidates: Array<{
        label: string;
        date: string | null;
        field: "execution" | "impediment";
        column:
          | "executive_justification_deadline"
          | "reallocation_deadline"
          | "executive_pl_deadline"
          | "chamber_deliberation_deadline";
      }> = [
        {
          label: "Justificativa Impedimento (30d)",
          date: am.executive_justification_deadline,
          field: "impediment",
          column: "executive_justification_deadline",
        },
        {
          label: "Indicação Remanejamento (30d)",
          date: am.reallocation_deadline,
          field: "impediment",
          column: "reallocation_deadline",
        },
        {
          label: "Envio PL Executivo (30d)",
          date: am.executive_pl_deadline,
          field: "execution",
          column: "executive_pl_deadline",
        },
        {
          label: "Deliberação Câmara (45d)",
          date: am.chamber_deliberation_deadline,
          field: "execution",
          column: "chamber_deliberation_deadline",
        },
      ];
      for (const c of candidates) {
        if (!c.date) continue;
        const targetMs = new Date(c.date).setHours(0, 0, 0, 0);
        const daysRemaining = Math.round((targetMs - todayMs) / 86400000);
        mapped.push({
          id: `am-${am.id}-${c.column}`,
          recordId: String(am.id),
          source: "emenda",
          amendmentField: c.field,
          amendmentColumn: c.column,
          code: am.amendment_number,
          title: am.title,
          deadlineType: c.label,
          deadlineAt: c.date,
          daysRemaining,
          status: am.status,
          href: "/legislativo/emendas",
        });
      }
    }

    for (const bk of booksRes.data ?? []) {
      if (!bk.executive_deadline) continue;
      const targetMs = new Date(bk.executive_deadline).setHours(0, 0, 0, 0);
      const daysRemaining = Math.round((targetMs - todayMs) / 86400000);
      mapped.push({
        id: `bk-${bk.id}`,
        recordId: String(bk.id),
        source: "autografo",
        code: `AUTÓGRAFO ${bk.entry_number}/${bk.entry_year}`,
        title: bk.title,
        deadlineType: "Sanção/Veto Executivo (LOM Art. 52)",
        deadlineAt: bk.executive_deadline,
        daysRemaining,
        status: bk.status,
        href: "/legislativo/livros",
      });
    }

    mapped.sort((a, b) => a.daysRemaining - b.daysRemaining);
    setItems(mapped);
    setLoading(false);
  }, [organization?.id]);

  useEffect(() => {
    void loadDeadlines();
  }, [loadDeadlines]);

  const totalCount = items.length;
  const pagedItems = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setBusy(true);
    setActionErr(null);
    try {
      const res = await createManualDeadlineAction(organization.id, newForm);
      if (!res.success) {
        setActionErr(res.error || "Não foi possível registrar prazo.");
        return;
      }
      setNewModalOpen(false);
      setNewForm({ title: "", protocolNumber: "", deadlineType: "regimental", deadlineAt: "", notes: "" });
      setActionMsg("Prazo regimental criado e adicionado ao monitoramento!");
      await loadDeadlines();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmExtend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !extendTarget) return;
    setBusy(true);
    setActionErr(null);
    try {
      const res = await extendDeadlineAction(organization.id, {
        source: extendTarget.source,
        recordId: extendTarget.recordId,
        newDeadlineDate: extendDate,
        reason: extendReason,
        amendmentField: extendTarget.amendmentField,
        amendmentColumn: extendTarget.amendmentColumn,
      });
      if (!res.success) {
        setActionErr(res.error || "Não foi possível prorrogar prazo.");
        return;
      }
      setExtendTarget(null);
      setExtendDate("");
      setExtendReason("");
      setActionMsg("Prazo prorrogado com registro na linha do tempo!");
      await loadDeadlines();
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteDeadline = async (item: TrackedDeadlineItem) => {
    if (!organization?.id) return;
    setBusy(true);
    setActionErr(null);
    try {
      const res = await completeDeadlineAction(organization.id, {
        source: item.source,
        recordId: item.recordId,
        note: `Prazo concluído via Painel de Prazos (${item.code}).`,
      });
      if (!res.success) {
        setActionErr(res.error || "Não foi possível concluir prazo.");
        return;
      }
      setActionMsg(`Prazo ${item.code} concluído e registrado no histórico!`);
      await loadDeadlines();
    } finally {
      setBusy(false);
    }
  };

  const overdueCount = items.filter((i) => i.daysRemaining < 0).length;
  const urgentCount = items.filter((i) => i.daysRemaining >= 0 && i.daysRemaining <= 5).length;

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Legislativo", href: "/legislativo" },
        { label: "Prazos LOM & Regimento", current: true },
      ]}
      topbarActions={
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => setNewModalOpen(true)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Novo Prazo Regimental
          </Button>
          <Link href="/legislativo/emendas">
            <Button variant="outline" size="sm">
              Emendas Impositivas
            </Button>
          </Link>
          <Link href="/ia?tab=document_generator&documentType=pedido_informacao">
            <Button variant="secondary" size="sm">
              <Sparkles className="h-3.5 w-3.5 mr-1" /> Cobrar com IA (LOM 15d)
            </Button>
          </Link>
        </div>
      }
    >
      <div className="space-y-6">
        {actionErr && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{actionErr}</div>
        )}
        {actionMsg && (
          <div className="p-3 rounded-lg border border-[#176B52]/40 bg-[#176B52]/10 text-xs text-[#34D399]">
            {actionMsg}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="p-4 border-line flex items-center justify-between">
            <div>
              <div className="text-xs text-muted">Prazos Monitorados</div>
              <div className="text-2xl font-bold text-ink">{items.length}</div>
            </div>
            <CalendarClock className="h-7 w-7 text-green opacity-80" />
          </Card>
          <Card className="p-4 border-line flex items-center justify-between">
            <div>
              <div className="text-xs text-muted">Vencem em até 5 dias</div>
              <div className="text-2xl font-bold text-amber-700">{urgentCount}</div>
            </div>
            <Clock className="h-7 w-7 text-amber-600 opacity-80" />
          </Card>
          <Card className="p-4 border-line flex items-center justify-between">
            <div>
              <div className="text-xs text-muted">Em Atraso Legal</div>
              <div className="text-2xl font-bold text-red-700">{overdueCount}</div>
            </div>
            <AlertTriangle className="h-7 w-7 text-red-600 opacity-80" />
          </Card>
        </div>

        <Card className="border-line">
          <CardHeader className="py-3 px-4 border-b border-line flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Clock className="h-4 w-4 text-green" /> Agenda de Prazos Ativos (Protocolos e Emendas)
            </CardTitle>
            <Link href="/legislativo/protocolos" className="text-xs text-green font-semibold hover:underline">
              Gerenciar Protocolos →
            </Link>
          </CardHeader>
          <CardContent className="p-4 text-xs">
            {loading ? (
              <p className="text-muted py-6 text-center">Carregando prazos do mandato...</p>
            ) : items.length === 0 ? (
              <div className="py-6 text-center space-y-2">
                <CheckCircle className="h-7 w-7 text-green mx-auto opacity-80" />
                <div className="font-semibold text-ink">
                  Nenhum prazo com data-limite pendente no momento
                </div>
                <p className="text-muted max-w-md mx-auto">
                  Sempre que você registrar um protocolo com vencimento ou uma emenda impositiva
                  em impedimento técnico, a contagem regressiva aparecerá aqui automaticamente.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-line">
                {pagedItems.map((item) => (
                  <div
                    key={item.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-green">{item.code}</span>
                        <Badge variant="neutral">{item.deadlineType}</Badge>
                        {item.daysRemaining < 0 ? (
                          <Badge variant="red">
                            Vencido há {Math.abs(item.daysRemaining)}d
                          </Badge>
                        ) : item.daysRemaining <= 5 ? (
                          <Badge variant="amber">Vence em {item.daysRemaining}d</Badge>
                        ) : (
                          <Badge variant="green">Faltam {item.daysRemaining}d</Badge>
                        )}
                      </div>
                      <div className="font-medium text-ink">{item.title}</div>
                      <div className="text-[11px] text-muted">
                        Vencimento: {new Date(item.deadlineAt).toLocaleDateString("pt-BR")}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setExtendTarget(item);
                          setExtendDate(String(item.deadlineAt).slice(0, 10));
                          setExtendReason("");
                        }}
                      >
                        Prorrogar
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleCompleteDeadline(item)}
                      >
                        <CheckCircle className="h-3.5 w-3.5 mr-1 text-green" /> Concluir
                      </Button>
                      <Link
                        href={`/ia?tab=document_generator&documentType=pedido_informacao&topic=${encodeURIComponent(
                          `Cobrança de resposta/cumprimento de prazo legal referente a ${item.code} (${item.title})`
                        )}`}
                      >
                        <Button variant="ghost" size="sm">
                          <Sparkles className="h-3.5 w-3.5 mr-1 text-green" /> Reiteração IA
                        </Button>
                      </Link>
                      <Link href={item.href}>
                        <Button variant="ghost" size="sm">
                          Abrir
                        </Button>
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {totalCount > PAGE_SIZE && (
              <div className="flex items-center justify-between pt-3 mt-3 border-t border-line text-xs text-muted">
                <span>
                  Página {page} de {Math.max(1, Math.ceil(totalCount / PAGE_SIZE))}
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Anterior
                  </Button>
                  <Button variant="outline" size="sm" disabled={page >= Math.ceil(totalCount / PAGE_SIZE)} onClick={() => setPage((p) => p + 1)}>
                    Próxima
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-line">
          <CardHeader className="py-3 px-4 border-b border-line">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Scale className="h-4 w-4 text-green" /> Guia Oficial de Prazos — {chamberGuideLabel}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {deadlineRules.map((rule) => (
              <div key={rule.title} className="p-3 rounded-lg border border-line bg-paper space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-green">
                    {rule.ruleRef}
                  </span>
                  <Badge variant="blue">{rule.deadlineLabel}</Badge>
                </div>
                <div className="font-semibold text-ink">{rule.title}</div>
                <p className="text-muted leading-relaxed">{rule.description}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Modal Criar Prazo Regimental Manual */}
      <Modal
        isOpen={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        title="Registrar Novo Prazo Regimental"
      >
        <form onSubmit={handleCreateManual} className="space-y-3 text-xs">
          <Input
            label="Título / Descrição do Prazo *"
            placeholder="Ex.: Resposta do Executivo ao Pedido de Informação nº 14/2026"
            value={newForm.title}
            onChange={(e) => setNewForm({ ...newForm, title: e.target.value })}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Input
              label="Código / Protocolo *"
              placeholder="Ex.: OF-014/2026"
              value={newForm.protocolNumber}
              onChange={(e) => setNewForm({ ...newForm, protocolNumber: e.target.value })}
              required
            />
            <Select
              label="Natureza"
              value={newForm.deadlineType}
              onChange={(e) =>
                setNewForm({
                  ...newForm,
                  deadlineType: e.target.value as "legal" | "regimental" | "administrative" | "internal" | "estimated",
                })
              }
              options={[
                { value: "regimental", label: "Regimental (RI)" },
                { value: "legal", label: "Legal (LOM)" },
                { value: "administrative", label: "Administrativo" },
                { value: "internal", label: "Interno" },
                { value: "estimated", label: "Estimado" },
              ]}
            />
            <Input
              label="Data Limite *"
              type="date"
              value={newForm.deadlineAt}
              onChange={(e) => setNewForm({ ...newForm, deadlineAt: e.target.value })}
              required
            />
          </div>
          <Textarea
            label="Observações (opcional)"
            rows={2}
            value={newForm.notes}
            onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Prazo
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Prorrogar Prazo */}
      <Modal
        isOpen={Boolean(extendTarget)}
        onClose={() => setExtendTarget(null)}
        title={`Prorrogar Prazo — ${extendTarget?.code || ""}`}
      >
        <form onSubmit={handleConfirmExtend} className="space-y-3 text-xs">
          <Input
            label="Nova Data Limite *"
            type="date"
            value={extendDate}
            onChange={(e) => setExtendDate(e.target.value)}
            required
          />
          <Textarea
            label="Justificativa Regimental da Prorrogação (obrigatória) *"
            rows={3}
            placeholder="Ex.: Prorrogação deferida em Plenário conforme Art. 219 do Regimento Interno."
            value={extendReason}
            onChange={(e) => setExtendReason(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setExtendTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="primary" disabled={busy || extendReason.trim().length < 3}>
              Confirmar Prorrogação
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
