"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClientShell } from "@/components/client-shell";
import { useOrganization } from "@/lib/tenant/context";
import { createClient } from "@/lib/supabase/client";
import {
  deleteParliamentaryAmendmentAction,
  listParliamentaryAmendmentsAction,
  saveChamberFiscalRclAction,
  upsertParliamentaryAmendmentAction,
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
  Textarea,
} from "@gabinete360/ui";
import {
  AlertTriangle,
  CheckCircle,
  Edit2,
  HeartPulse,
  PiggyBank,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";

interface AmendmentRow {
  id: string;
  fiscal_year: number;
  amendment_number: string;
  code_digit: 6 | 7;
  title: string;
  beneficiary_entity: string;
  beneficiary_cnpj: string | null;
  area:
    | "saude"
    | "educacao"
    | "infraestrutura"
    | "assistencia_social"
    | "cultura_esporte"
    | "agricultura"
    | "outros";
  is_health_mandatory: boolean;
  allocated_amount: number;
  executed_amount: number;
  status:
    | "planejada"
    | "protocolada"
    | "aprovada_loa"
    | "impedimento_tecnico"
    | "remanejada"
    | "em_execucao"
    | "liquidada"
    | "cancelada";
  technical_impediment_reason: string | null;
  executive_justification_deadline: string | null;
  reallocation_deadline: string | null;
  executive_pl_deadline: string | null;
  chamber_deliberation_deadline: string | null;
  legislative_item_id?: string | null;
  notes: string | null;
}

const AREA_LABELS: Record<AmendmentRow["area"], string> = {
  saude: "Saúde (Cota Obrigatória 50%)",
  educacao: "Educação",
  infraestrutura: "Infraestrutura / Estradas",
  assistencia_social: "Assistência Social",
  cultura_esporte: "Cultura e Esporte",
  agricultura: "Agricultura / Rural",
  outros: "Outros Serviços",
};

const STATUS_LABELS: Record<AmendmentRow["status"], string> = {
  planejada: "Planejada",
  protocolada: "Protocolada",
  aprovada_loa: "Aprovada na LOA",
  impedimento_tecnico: "Impedimento Técnico",
  remanejada: "Remanejada",
  em_execucao: "Em Execução",
  liquidada: "Liquidada",
  cancelada: "Cancelada",
};

function fmtCurrency(val: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(val || 0);
}

export default function EmendasImpositivasPage() {
  const { organization, isLeadership: isLeader } = useOrganization();

  const [fiscalYear, setFiscalYear] = useState<number>(new Date().getFullYear());
  const [rclInput, setRclInput] = useState<string>("180000000");
  const [rows, setRows] = useState<AmendmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [amendmentNumber, setAmendmentNumber] = useState("EM-001/2026");
  const [codeDigit, setCodeDigit] = useState<6 | 7>(7);
  const [title, setTitle] = useState("");
  const [beneficiaryEntity, setBeneficiaryEntity] = useState("");
  const [beneficiaryCnpj, setBeneficiaryCnpj] = useState("");
  const [area, setArea] = useState<AmendmentRow["area"]>("saude");
  const [allocatedAmount, setAllocatedAmount] = useState("50000");
  const [executedAmount, setExecutedAmount] = useState("0");
  const [status, setStatus] = useState<AmendmentRow["status"]>("planejada");
  const [impedimentReason, setImpedimentReason] = useState("");
  const [execJustificationDeadline, setExecJustificationDeadline] = useState("");
  const [reallocationDeadline, setReallocationDeadline] = useState("");
  const [execPlDeadline, setExecPlDeadline] = useState("");
  const [chamberDeliberationDeadline, setChamberDeliberationDeadline] = useState("");
  const [chamberSeats, setChamberSeats] = useState<number>(15);
  const [notes, setNotes] = useState("");
  const [legislativeItemId, setLegislativeItemId] = useState("");
  const [legItems, setLegItems] = useState<Array<{ id: string; number: string; year: number; title: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [savingRcl, setSavingRcl] = useState(false);
  const [rclFeedback, setRclFeedback] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; num: string } | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const loadData = useCallback(async () => {
    if (!organization?.id) return;
    setLoading(true);
    setError(null);
    const supabase = createClient();
    const [res, govCtxRes, legRes] = await Promise.all([
      listParliamentaryAmendmentsAction(organization.id, fiscalYear),
      supabase.rpc("get_chamber_governance_context", { p_org_id: organization.id }),
      supabase
        .from("legislative_items")
        .select("id, number, year, title")
        .eq("organization_id", organization.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(60),
    ]);
    const gov = govCtxRes.data as any;
    const totalSeats = Number(gov?.legislature?.total_seats);
    if (Number.isFinite(totalSeats) && totalSeats > 0) {
      setChamberSeats(totalSeats);
    }
    const persistedRcl = gov?.governance_config?.fiscal_rcl_by_year?.[String(fiscalYear)];
    if (persistedRcl !== undefined && persistedRcl !== null) {
      setRclInput(String(persistedRcl));
    }
    setLegItems((legRes.data ?? []) as Array<{ id: string; number: string; year: number; title: string }>);
    if (!res.success) {
      setError(res.error || "Erro ao carregar emendas impositivas.");
    } else {
      setRows((res.data || []) as AmendmentRow[]);
    }
    setLoading(false);
  }, [organization?.id, fiscalYear]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeRows = rows.filter((r) => r.status !== "cancelada");
  const totalAllocated = activeRows.reduce((acc, r) => acc + Number(r.allocated_amount || 0), 0);
  const totalHealth = activeRows
    .filter((r) => r.area === "saude" || r.is_health_mandatory)
    .reduce((acc, r) => acc + Number(r.allocated_amount || 0), 0);
  const totalExecuted = activeRows.reduce((acc, r) => acc + Number(r.executed_amount || 0), 0);

  const rclVal = Math.max(0, Number(rclInput) || 0);
  const globalLimit2Pct = rclVal * 0.02;
  const perCouncilorLimit = globalLimit2Pct / Math.max(1, chamberSeats); // LOM Art. 20 § 2º: cadeiras ativas da legislatura
  const healthPercent = totalAllocated > 0 ? Math.round((totalHealth / totalAllocated) * 100) : 0;
  const healthCompliant = totalAllocated === 0 || healthPercent >= 50;

  const openNewModal = () => {
    setEditingId(undefined);
    setAmendmentNumber(`EM-${String(rows.length + 1).padStart(3, "0")}/${fiscalYear}`);
    setCodeDigit(7);
    setTitle("");
    setBeneficiaryEntity("");
    setBeneficiaryCnpj("");
    setArea("saude");
    setAllocatedAmount("50000");
    setExecutedAmount("0");
    setStatus("planejada");
    setImpedimentReason("");
    setExecJustificationDeadline("");
    setReallocationDeadline("");
    setExecPlDeadline("");
    setChamberDeliberationDeadline("");
    setLegislativeItemId("");
    setNotes("");
    setModalOpen(true);
  };

  const openEditModal = (r: AmendmentRow) => {
    setEditingId(r.id);
    setAmendmentNumber(r.amendment_number);
    setCodeDigit(r.code_digit);
    setTitle(r.title);
    setBeneficiaryEntity(r.beneficiary_entity);
    setBeneficiaryCnpj(r.beneficiary_cnpj || "");
    setArea(r.area);
    setAllocatedAmount(String(r.allocated_amount));
    setExecutedAmount(String(r.executed_amount));
    setStatus(r.status);
    setImpedimentReason(r.technical_impediment_reason || "");
    setExecJustificationDeadline(r.executive_justification_deadline ? r.executive_justification_deadline.slice(0, 10) : "");
    setReallocationDeadline(r.reallocation_deadline ? r.reallocation_deadline.slice(0, 10) : "");
    setExecPlDeadline(r.executive_pl_deadline ? r.executive_pl_deadline.slice(0, 10) : "");
    setChamberDeliberationDeadline(r.chamber_deliberation_deadline ? r.chamber_deliberation_deadline.slice(0, 10) : "");
    setLegislativeItemId(r.legislative_item_id || "");
    setNotes(r.notes || "");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setSaving(true);
    setError(null);
    const res = await upsertParliamentaryAmendmentAction(organization.id, {
      ...(editingId ? { id: editingId } : {}),
      fiscal_year: fiscalYear,
      amendment_number: amendmentNumber,
      code_digit: codeDigit,
      title,
      beneficiary_entity: beneficiaryEntity,
      beneficiary_cnpj: beneficiaryCnpj,
      area,
      is_health_mandatory: area === "saude",
      allocated_amount: Math.max(0, Number(allocatedAmount) || 0),
      executed_amount: Math.max(0, Number(executedAmount) || 0),
      status,
      technical_impediment_reason: impedimentReason,
      executive_justification_deadline: execJustificationDeadline || undefined,
      reallocation_deadline: reallocationDeadline || undefined,
      executive_pl_deadline: execPlDeadline || undefined,
      chamber_deliberation_deadline: chamberDeliberationDeadline || undefined,
      legislative_item_id: legislativeItemId || null,
      notes,
    });
    setSaving(false);
    if (!res.success) {
      setError(res.error || "Não foi possível salvar a emenda.");
      return;
    }
    setModalOpen(false);
    await loadData();
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !isLeader || !deleteTarget) return;
    const res = await deleteParliamentaryAmendmentAction(organization.id, deleteTarget.id, deleteReason);
    if (!res.success) {
      setError(res.error || "Não foi possível remover a emenda.");
      return;
    }
    setDeleteTarget(null);
    setDeleteReason("");
    await loadData();
  };

  const handleSaveRcl = async () => {
    if (!organization?.id) return;
    setSavingRcl(true);
    setRclFeedback(null);
    setError(null);
    const res = await saveChamberFiscalRclAction(organization.id, fiscalYear, rclVal);
    setSavingRcl(false);
    if (!res.success) {
      setError(res.error || "Erro ao salvar RCL.");
      return;
    }
    setRclFeedback(`RCL ${fiscalYear} salva na governança da Câmara!`);
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Legislativo", href: "/legislativo" },
        { label: "Emendas Impositivas (LOM Art. 125-A)", current: true },
      ]}
      topbarActions={
        <div className="flex items-center gap-2">
          <Link href="/legislativo/prazos">
            <Button variant="outline" size="sm">
              Prazos LOM/RI
            </Button>
          </Link>
          <Button variant="primary" size="sm" onClick={openNewModal}>
            <Plus className="h-4 w-4 mr-1" /> Nova Emenda
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3.5 text-xs flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <strong className="text-green">Emendas Individuais Impositivas (LOA Municipal)</strong>
            <p className="text-ink mt-0.5">
              Limite global de <strong>2% da RCL</strong> dividido igualmente pelas{" "}
              <strong>{chamberSeats} cadeiras da Câmara</strong>, com mínimo obrigatório de{" "}
              <strong>50% em Saúde</strong> e classificação orçamentária por dígito (
              <strong>6 = Atividade</strong> · <strong>7 = Projeto</strong>).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label className="font-semibold text-ink">Exercício:</label>
            <select
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
              className="h-8 rounded border border-line bg-white px-2 text-xs text-ink"
            >
              {[2025, 2026, 2027].map((y) => (
                <option key={y} value={y}>
                  LOA {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="p-4 border-line space-y-1">
            <div className="text-xs text-muted">Cota Individual Estimada (2% RCL ÷ {chamberSeats})</div>
            <div className="text-xl font-bold text-ink">{fmtCurrency(perCouncilorLimit)}</div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
              <span className="text-muted">RCL (R$):</span>
              <input
                type="number"
                value={rclInput}
                onChange={(e) => setRclInput(e.target.value)}
                className="w-28 border border-line rounded px-1.5 py-0.5 text-[11px] bg-white"
              />
              {isLeader && (
                <button
                  type="button"
                  disabled={savingRcl}
                  onClick={() => void handleSaveRcl()}
                  title="Salvar RCL persistida na governança da Câmara"
                  className="inline-flex items-center gap-1 rounded border border-green/40 bg-mint/30 px-1.5 py-0.5 text-[10px] font-semibold text-green hover:bg-mint/60 cursor-pointer"
                >
                  <Save className="h-3 w-3" /> Salvar RCL
                </button>
              )}
            </div>
            {rclFeedback && <div className="text-[10px] text-green font-semibold">{rclFeedback}</div>}
          </Card>

          <Card className="p-4 border-line space-y-1">
            <div className="text-xs text-muted flex items-center gap-1">
              <PiggyBank className="h-3.5 w-3.5 text-green" /> Total Alocado ({fiscalYear})
            </div>
            <div className="text-xl font-bold text-green">{fmtCurrency(totalAllocated)}</div>
            <div className="text-[11px] text-muted">
              {perCouncilorLimit > 0
                ? `${Math.round((totalAllocated / perCouncilorLimit) * 100)}% da cota estimada`
                : "Informe a RCL para calcular"}
            </div>
          </Card>

          <Card className="p-4 border-line space-y-1">
            <div className="text-xs text-muted flex items-center gap-1">
              <HeartPulse className="h-3.5 w-3.5 text-green" /> Parcela Saúde (mín. 50%)
            </div>
            <div
              className={`text-xl font-bold ${
                healthCompliant ? "text-green" : "text-red-700"
              }`}
            >
              {fmtCurrency(totalHealth)} ({healthPercent}%)
            </div>
            <div className="text-[11px]">
              {healthCompliant ? (
                <span className="text-green font-medium flex items-center gap-1">
                  <CheckCircle className="h-3 w-3" /> Regra dos 50% cumprida
                </span>
              ) : (
                <span className="text-red-700 font-medium flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" /> Abaixo de 50% em Saúde!
                </span>
              )}
            </div>
          </Card>

          <Card className="p-4 border-line space-y-1">
            <div className="text-xs text-muted">Executado / Liquidado</div>
            <div className="text-xl font-bold text-ink">{fmtCurrency(totalExecuted)}</div>
            <div className="text-[11px] text-muted">
              {totalAllocated > 0
                ? `${Math.round((totalExecuted / totalAllocated) * 100)}% do alocado`
                : "Sem emendas alocadas"}
            </div>
          </Card>
        </div>

        {error && (
          <div className="p-3 rounded border border-red-200 bg-red-50 text-xs text-red-700">
            {error}
          </div>
        )}

        <Card className="border-line">
          <CardHeader className="py-3 px-4 border-b border-line flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold">
              Carteira de Emendas do Mandato — LOA {fiscalYear}
            </CardTitle>
            <span className="text-xs text-muted">{rows.length} registro(s)</span>
          </CardHeader>
          <CardContent className="p-4 text-xs">
            {loading ? (
              <p className="text-muted py-6 text-center">Carregando emendas...</p>
            ) : rows.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-muted">
                  Nenhuma emenda impositiva cadastrada para LOA {fiscalYear}.
                </p>
                <Button variant="primary" size="sm" onClick={openNewModal}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Cadastrar Primeira Emenda
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {rows.map((r) => (
                  <div
                    key={r.id}
                    className="p-3.5 rounded-lg border border-line bg-paper flex flex-col md:flex-row md:items-center md:justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-green">
                          {r.amendment_number}
                        </span>
                        <Badge variant="blue">
                          Dígito {r.code_digit} ({r.code_digit === 6 ? "Atividade" : "Projeto"})
                        </Badge>
                        <Badge variant={r.area === "saude" ? "green" : "neutral"}>
                          {AREA_LABELS[r.area]}
                        </Badge>
                        <Badge
                          variant={
                            r.status === "impedimento_tecnico"
                              ? "red"
                              : r.status === "liquidada"
                              ? "green"
                              : "amber"
                          }
                        >
                          {STATUS_LABELS[r.status]}
                        </Badge>
                      </div>
                      <div className="font-semibold text-ink text-sm">{r.title}</div>
                      <div className="text-muted">
                        <strong>Beneficiário:</strong> {r.beneficiary_entity}
                        {r.beneficiary_cnpj ? ` · CNPJ ${r.beneficiary_cnpj}` : ""} ·{" "}
                        <strong>Alocado:</strong> {fmtCurrency(Number(r.allocated_amount))} ·{" "}
                        <strong>Executado:</strong> {fmtCurrency(Number(r.executed_amount))}
                      </div>
                      {r.technical_impediment_reason && (
                        <div className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                          <strong>Impedimento Técnico:</strong> {r.technical_impediment_reason}
                        </div>
                      )}
                      {(r.executive_justification_deadline ||
                        r.reallocation_deadline ||
                        r.executive_pl_deadline ||
                        r.chamber_deliberation_deadline) && (
                        <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-muted">
                          {r.executive_justification_deadline && (
                            <Badge variant="neutral">
                              Justif. Executivo: {new Date(r.executive_justification_deadline).toLocaleDateString("pt-BR")}
                            </Badge>
                          )}
                          {r.reallocation_deadline && (
                            <Badge variant="neutral">
                              Remanejamento: {new Date(r.reallocation_deadline).toLocaleDateString("pt-BR")}
                            </Badge>
                          )}
                          {r.executive_pl_deadline && (
                            <Badge variant="neutral">
                              PL Executivo: {new Date(r.executive_pl_deadline).toLocaleDateString("pt-BR")}
                            </Badge>
                          )}
                          {r.chamber_deliberation_deadline && (
                            <Badge variant="neutral">
                              Delib. Câmara: {new Date(r.chamber_deliberation_deadline).toLocaleDateString("pt-BR")}
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Link
                        href={`/ia?tab=document_generator&documentType=oficio&topic=${encodeURIComponent(
                          `Acompanhamento de execução da Emenda Impositiva ${r.amendment_number} (${r.title}) no valor de ${fmtCurrency(
                            Number(r.allocated_amount)
                          )} para ${r.beneficiary_entity}, nos termos da Lei Orgânica Municipal`
                        )}`}
                      >
                        <Button variant="outline" size="sm">
                          <Sparkles className="h-3.5 w-3.5 mr-1 text-green" /> Gerar Ofício IA
                        </Button>
                      </Link>
                      <Button variant="secondary" size="sm" onClick={() => openEditModal(r)}>
                        <Edit2 className="h-3.5 w-3.5" />
                      </Button>
                      {isLeader && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-red-700"
                          onClick={() => {
                            setDeleteTarget({ id: r.id, num: r.amendment_number });
                            setDeleteReason("");
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? `Editar Emenda ${amendmentNumber}` : "Nova Emenda Impositiva"}
      >
        <form onSubmit={handleSave} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Número *</label>
              <Input
                value={amendmentNumber}
                onChange={(e) => setAmendmentNumber(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Dígito Orçamentário *</label>
              <select
                value={codeDigit}
                onChange={(e) => setCodeDigit(Number(e.target.value) as 6 | 7)}
                className="w-full h-9 rounded border border-line bg-white px-2 text-xs text-ink"
              >
                <option value={7}>7 — Projeto (obra / equipamento)</option>
                <option value={6}>6 — Atividade (custeio / manutenção)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Objeto da Emenda *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Aquisição de equipamentos odontológicos para UBS do Município"
              required
            />
          </div>

          {legItems.length > 0 && (
            <div>
              <label className="font-semibold block mb-1">Vincular à Propositura / Projeto da LOA (Opcional)</label>
              <select
                value={legislativeItemId}
                onChange={(e) => setLegislativeItemId(e.target.value)}
                className="w-full h-9 rounded border border-line bg-white px-2 text-xs text-ink"
              >
                <option value="">Sem vínculo específico...</option>
                {legItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.number}/{it.year} — {it.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Entidade / Órgão Beneficiário *</label>
              <Input
                value={beneficiaryEntity}
                onChange={(e) => setBeneficiaryEntity(e.target.value)}
                placeholder="Ex.: Fundo Municipal de Saúde / APAE"
                required
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">CNPJ (opcional)</label>
              <Input
                value={beneficiaryCnpj}
                onChange={(e) => setBeneficiaryCnpj(e.target.value)}
                placeholder="00.000.000/0001-00"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Área Temática *</label>
              <select
                value={area}
                onChange={(e) => setArea(e.target.value as AmendmentRow["area"])}
                className="w-full h-9 rounded border border-line bg-white px-2 text-xs text-ink"
              >
                {Object.entries(AREA_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Situação *</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as AmendmentRow["status"])}
                className="w-full h-9 rounded border border-line bg-white px-2 text-xs text-ink"
              >
                {Object.entries(STATUS_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Valor Alocado (R$) *</label>
              <Input
                type="number"
                step="0.01"
                value={allocatedAmount}
                onChange={(e) => setAllocatedAmount(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Valor Executado (R$)</label>
              <Input
                type="number"
                step="0.01"
                value={executedAmount}
                onChange={(e) => setExecutedAmount(e.target.value)}
              />
            </div>
          </div>

          {status === "impedimento_tecnico" && (
            <div>
              <label className="font-semibold block mb-1 text-amber-800">
                Razão do Impedimento Técnico (LOM Art. 125-A § 3º)
              </label>
              <Textarea
                value={impedimentReason}
                onChange={(e) => setImpedimentReason(e.target.value)}
                rows={2}
                placeholder="Descreva a justificativa técnica encaminhada pelo Executivo..."
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="font-semibold block mb-1">Prazo Justif. Executivo (30d)</label>
              <Input
                type="date"
                value={execJustificationDeadline}
                onChange={(e) => setExecJustificationDeadline(e.target.value)}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prazo Indicação Remanejamento (30d)</label>
              <Input
                type="date"
                value={reallocationDeadline}
                onChange={(e) => setReallocationDeadline(e.target.value)}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prazo Envio PL Executivo (30d)</label>
              <Input
                type="date"
                value={execPlDeadline}
                onChange={(e) => setExecPlDeadline(e.target.value)}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prazo Deliberação Câmara (45d)</label>
              <Input
                type="date"
                value={chamberDeliberationDeadline}
                onChange={(e) => setChamberDeliberationDeadline(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Observações / Processo</label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Emenda"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Remover Emenda ${deleteTarget?.num || ""}`}
        description="A emenda será movida para o Arquivo/Lixeira preservando a auditoria orçamentária."
      >
        <form onSubmit={handleConfirmDelete} className="space-y-3 text-xs">
          <Input
            label="Motivo (opcional)"
            placeholder="Ex.: Substituída por remanejamento ou duplicada"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" size="sm">
              Mover para Lixeira
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
