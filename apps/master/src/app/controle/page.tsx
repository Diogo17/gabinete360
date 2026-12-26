"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  NoticeBanner,
  Select,
  SkeletonLoader,
  Textarea,
} from "@gabinete360/ui";
import {
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  KeyRound,
  Mail,
  Plus,
  Power,
  QrCode,
  Receipt,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Users,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  confirmManualBillingPaymentByIdAction,
  createChamberQuickWorkflowAction,
  createCouncilorFromControlCenterAction,
  createManualBillingChargeAction,
  getMasterControlCenterOverviewAction,
  resetAndSendCouncilorCredentialsAction,
  savePlatformBillingSettingsAction,
  sendManualBillingChargeEmailAction,
  toggleCouncilorAccessFromControlCenterAction,
  updateChamberAccessAndModulesAction,
  updateManualChargeStatusAction,
  type ControlCenterChamberSummary,
  type ControlCenterChargeRow,
  type ControlCenterPlatformSettings,
} from "../../lib/actions/master-control-center";
import { formatCurrencyBrl } from "../../lib/billing/pix-brcode";

type WorkspaceTab = "chamber" | "councilors" | "billing";

const CHARGE_STATUS_BADGE: Record<
  ControlCenterChargeRow["status"],
  { label: string; variant: "neutral" | "blue" | "green" | "amber" | "red" }
> = {
  pending: { label: "Aguardando Envio", variant: "amber" },
  sent: { label: "Enviada p/ Câmara", variant: "blue" },
  paid: { label: "Pago / Liberado", variant: "green" },
  overdue: { label: "Em Atraso", variant: "red" },
  cancelled: { label: "Cancelada", variant: "neutral" },
};

export default function MasterControlCenterPage() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [chambers, setChambers] = useState<ControlCenterChamberSummary[]>([]);
  const [plans, setPlans] = useState<
    Array<{ id: string; plan_key: string; name: string; price_cents: number }>
  >([]);
  const [modules, setModules] = useState<
    Array<{ id: string; module_key: string; name: string; description: string }>
  >([]);
  const [billingSettings, setBillingSettings] = useState<ControlCenterPlatformSettings | null>(null);
  const [allCharges, setAllCharges] = useState<ControlCenterChargeRow[]>([]);
  const [selectedChamberId, setSelectedChamberId] = useState<string>("");
  const [chamberSearch, setChamberSearch] = useState("");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("chamber");

  // Baixa rápida por ID
  const [quickPayId, setQuickPayId] = useState("");
  const [quickPayNote, setQuickPayNote] = useState("");
  const [quickPayDays, setQuickPayDays] = useState("30");

  // Modais
  const [isNewChamberOpen, setIsNewChamberOpen] = useState(false);
  const [newChamberForm, setNewChamberForm] = useState({
    name: "",
    slug: "",
    municipality: "",
    state: "MG",
    planKey: "chamber",
    totalSeats: "15",
    includeVice2: false,
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    presidentEmail: "",
    presidentPassword: "",
  });

  const [isNewCouncilorOpen, setIsNewCouncilorOpen] = useState(false);
  const [newCouncilorForm, setNewCouncilorForm] = useState({
    fullName: "",
    parliamentaryName: "",
    party: "",
    seatNumber: "",
    loginEmail: "",
    password: "",
    createIndividualCabinet: true,
    cabinetPlanKey: "pro",
    sendEmail: true,
  });

  const [accessPacketModal, setAccessPacketModal] = useState<{
    councilorName: string;
    loginEmail: string;
    temporaryPassword: string;
    loginUrl: string;
    copyableText: string;
    emailSent: boolean;
    emailNotice?: string;
  } | null>(null);

  const [isBillingSettingsOpen, setIsBillingSettingsOpen] = useState(false);
  const [pixForm, setPixForm] = useState({
    pixKey: "",
    pixKeyType: "cnpj" as ControlCenterPlatformSettings["pix_key_type"],
    beneficiaryName: "",
    beneficiaryCity: "",
    beneficiaryDocument: "",
    defaultBoletoInstructions: "",
    supportEmail: "",
    supportWhatsapp: "",
  });

  const [chargeForm, setChargeForm] = useState({
    referenceMonth: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`,
    description: "Licença Mensal — Gabinete Digital 360° (Câmara + Plenário)",
    amountReais: "3900.00",
    paymentMethod: "pix_e_boleto" as "pix" | "boleto" | "pix_e_boleto",
    boletoDigitableLine: "",
    boletoUrl: "",
    dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    chamberEmail: "",
    autoActivateOnPaid: true,
    sendEmailNow: true,
  });

  const [copyPreviewModal, setCopyPreviewModal] = useState<{
    title: string;
    text: string;
    pixEmv?: string | null;
  } | null>(null);

  const [chamberConfigDraft, setChamberConfigDraft] = useState<{
    status: "active" | "suspended";
    planKey: string;
    subscriptionEndsAt: string;
    totalSeats: string;
    includeVice2: boolean;
    enabledModuleKeys: string[];
    cascadeToCabinets: boolean;
  }>({
    status: "active",
    planKey: "chamber",
    subscriptionEndsAt: "",
    totalSeats: "15",
    includeVice2: true,
    enabledModuleKeys: [],
    cascadeToCabinets: true,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getMasterControlCenterOverviewAction();
      if (!res.success || !res.data) {
        setError(res.error || "Não foi possível carregar a Central de Controle.");
        return;
      }
      setChambers(res.data.chambers);
      setPlans(res.data.plans);
      setModules(res.data.modules);
      setBillingSettings(res.data.billingSettings);
      setAllCharges(res.data.charges);

      const bs = res.data.billingSettings;
      setPixForm({
        pixKey: bs.pix_key,
        pixKeyType: bs.pix_key_type,
        beneficiaryName: bs.beneficiary_name,
        beneficiaryCity: bs.beneficiary_city,
        beneficiaryDocument: bs.beneficiary_document || "",
        defaultBoletoInstructions: bs.default_boleto_instructions,
        supportEmail: bs.support_email || "",
        supportWhatsapp: bs.support_whatsapp || "",
      });

      setSelectedChamberId((prev) => {
        if (prev && res.data.chambers.some((c) => c.organizationId === prev)) {
          return prev;
        }
        return res.data.chambers[0]?.organizationId || "";
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedChamber = useMemo(
    () => chambers.find((c) => c.organizationId === selectedChamberId) ?? null,
    [chambers, selectedChamberId]
  );

  useEffect(() => {
    if (!selectedChamber) return;
    setChamberConfigDraft({
      status: selectedChamber.status === "suspended" ? "suspended" : "active",
      planKey: selectedChamber.planKey || "chamber",
      subscriptionEndsAt: selectedChamber.subscriptionEndsAt
        ? selectedChamber.subscriptionEndsAt.slice(0, 10)
        : "",
      totalSeats: String(selectedChamber.totalSeats || 15),
      includeVice2: selectedChamber.includeVice2,
      enabledModuleKeys: selectedChamber.enabledModuleKeys,
      cascadeToCabinets: true,
    });
    setChargeForm((prev) => ({
      ...prev,
      chamberEmail: selectedChamber.chamberContactEmail || prev.chamberEmail,
      amountReais: (selectedChamber.planPriceCents / 100).toFixed(2),
    }));
  }, [selectedChamber]);

  const filteredChambers = useMemo(() => {
    const q = chamberSearch.trim().toLowerCase();
    if (!q) return chambers;
    return chambers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.municipality.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q)
    );
  }, [chambers, chamberSearch]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(`${label} copiado para a área de transferência!`);
    } catch {
      setError("Não foi possível copiar automaticamente; selecione e copie o texto exibido.");
    }
  };

  const handleConfirmById = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPayId.trim()) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await confirmManualBillingPaymentByIdAction(quickPayId, {
        paidNote: quickPayNote || undefined,
        extendDays: Number(quickPayDays || 30),
      });
      if (!res.success) {
        setError(res.error || "Não foi possível confirmar o pagamento.");
        return;
      }
      setQuickPayId("");
      setQuickPayNote("");
      setFeedback(
        `Pagamento ${res.paymentIdCode} confirmado com sucesso! Assinatura e ${res.unlockedCount} acesso(s) liberados.`
      );
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateChamber = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await createChamberQuickWorkflowAction({
        name: newChamberForm.name,
        slug: newChamberForm.slug,
        municipality: newChamberForm.municipality,
        state: newChamberForm.state,
        planKey: newChamberForm.planKey,
        totalSeats: Number(newChamberForm.totalSeats || 15),
        includeVice2: newChamberForm.includeVice2,
        contactName: newChamberForm.contactName,
        contactEmail: newChamberForm.contactEmail,
        contactPhone: newChamberForm.contactPhone || undefined,
        presidentEmail: newChamberForm.presidentEmail,
        presidentPassword: newChamberForm.presidentPassword,
      });
      if (!res.success) {
        setError(res.error || "Erro ao cadastrar nova Câmara.");
        return;
      }
      setIsNewChamberOpen(false);
      setFeedback(`Câmara "${newChamberForm.name}" provisionada com sucesso!`);
      setNewChamberForm({
        name: "",
        slug: "",
        municipality: "",
        state: "MG",
        planKey: "chamber",
        totalSeats: "15",
        includeVice2: false,
        contactName: "",
        contactEmail: "",
        contactPhone: "",
        presidentEmail: "",
        presidentPassword: "",
      });
      await loadData();
      if (res.chamberOrganizationId) setSelectedChamberId(res.chamberOrganizationId);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveChamberAccess = async () => {
    if (!selectedChamber) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateChamberAccessAndModulesAction(selectedChamber.organizationId, {
        status: chamberConfigDraft.status,
        planKey: chamberConfigDraft.planKey,
        subscriptionEndsAt: chamberConfigDraft.subscriptionEndsAt || null,
        totalSeats: Number(chamberConfigDraft.totalSeats || 15),
        includeVice2: chamberConfigDraft.includeVice2,
        enabledModuleKeys: chamberConfigDraft.enabledModuleKeys,
        cascadeToCabinets: chamberConfigDraft.cascadeToCabinets,
      });
      if (!res.success) {
        setError(res.error || "Erro ao salvar acessos da Câmara.");
        return;
      }
      setFeedback("Acessos, módulos e estrutura da Câmara atualizados e sincronizados!");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCouncilor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedChamber) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createCouncilorFromControlCenterAction(selectedChamber.organizationId, {
        fullName: newCouncilorForm.fullName,
        parliamentaryName: newCouncilorForm.parliamentaryName,
        party: newCouncilorForm.party || undefined,
        seatNumber: newCouncilorForm.seatNumber ? Number(newCouncilorForm.seatNumber) : null,
        loginEmail: newCouncilorForm.loginEmail,
        password: newCouncilorForm.password || undefined,
        createIndividualCabinet: newCouncilorForm.createIndividualCabinet,
        cabinetPlanKey: newCouncilorForm.cabinetPlanKey,
        sendEmail: newCouncilorForm.sendEmail,
      });
      if (!res.success || !res.accessPacket) {
        setError(res.error || "Erro ao criar vereador vinculado.");
        return;
      }
      setIsNewCouncilorOpen(false);
      setNewCouncilorForm({
        fullName: "",
        parliamentaryName: "",
        party: "",
        seatNumber: "",
        loginEmail: "",
        password: "",
        createIndividualCabinet: true,
        cabinetPlanKey: "pro",
        sendEmail: true,
      });
      setAccessPacketModal({
        ...res.accessPacket,
        emailSent: res.emailResult.sent,
        emailNotice: res.emailResult.sent
          ? "E-mail enviado diretamente para o vereador!"
          : res.emailResult.error
            ? `Falha ao enviar e-mail (${res.emailResult.error}) — copie os dados abaixo e envie manualmente.`
            : "Provedor de e-mail não configurado neste ambiente — copie os dados abaixo e envie pelo WhatsApp/E-mail.",
      });
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedChamber?.tenantId) {
      setError("Esta Câmara ainda não possui tenant de assinatura vinculado.");
      return;
    }
    const rawAmt = chargeForm.amountReais.trim().replace(/[^\d.,]/g, "");
    const normalizedStr = rawAmt.includes(",")
      ? rawAmt.replace(/\./g, "").replace(",", ".")
      : rawAmt;
    const normalizedCents = Math.round(Number(normalizedStr) * 100);
    if (!Number.isFinite(normalizedCents) || normalizedCents <= 0) {
      setError("Informe um valor monetário válido.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await createManualBillingChargeAction({
        tenantId: selectedChamber.tenantId,
        organizationId: selectedChamber.organizationId,
        planId: selectedChamber.planId,
        referenceMonth: chargeForm.referenceMonth,
        description: chargeForm.description,
        amountCents: normalizedCents,
        paymentMethod: chargeForm.paymentMethod,
        boletoDigitableLine: chargeForm.boletoDigitableLine || undefined,
        boletoUrl: chargeForm.boletoUrl || undefined,
        dueDate: chargeForm.dueDate,
        chamberEmail: chargeForm.chamberEmail,
        autoActivateOnPaid: chargeForm.autoActivateOnPaid,
        sendEmailNow: chargeForm.sendEmailNow,
      });
      if (!res.success || !res.charge) {
        setError(res.error || "Erro ao gerar cobrança.");
        return;
      }
      setCopyPreviewModal({
        title: `Cobrança ${res.charge.payment_id_code} gerada!`,
        text: res.copyableText,
        pixEmv: res.charge.pix_payload_emv,
      });
      setFeedback(
        res.emailResult?.sent
          ? `Cobrança ${res.charge.payment_id_code} gerada e enviada para ${res.charge.chamber_email}!`
          : `Cobrança ${res.charge.payment_id_code} gerada! Copie os dados PIX/Boleto para encaminhar à Câmara.`
      );
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const pendingChargesCount = allCharges.filter(
    (c) => c.status === "pending" || c.status === "sent" || c.status === "overdue"
  ).length;
  const totalCouncilorsWithLogin = chambers.reduce(
    (acc, ch) => acc + ch.councilors.filter((v) => Boolean(v.userId)).length,
    0
  );

  return (
    <MasterShell
      title="Central de Controle Master"
      subtitle="Cadastre Câmaras, libere acessos/módulos, gere acessos em cadeia dos vereadores e dê baixa manual de PIX/Boleto por ID"
      breadcrumbs={[
        { label: "Dashboard Master", href: "/" },
        { label: "Central de Controle", current: true },
      ]}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setIsBillingSettingsOpen(true)}>
            <Settings className="h-4 w-4 mr-1" /> Chave PIX &amp; Dados Recebimento
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={() => setIsNewChamberOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Nova Câmara Municipal
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {error && (
          <NoticeBanner variant="warning">
            <strong>Atenção:</strong> {error}
          </NoticeBanner>
        )}
        {feedback && (
          <NoticeBanner variant="info">
            <strong>Confirmação:</strong> {feedback}
          </NoticeBanner>
        )}

        {/* Resumo + Barra Rápida de Baixa por ID */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-3">
            <Card>
              <CardContent className="pt-3.5 text-xs">
                <div className="text-muted">Câmaras Ativas</div>
                <div className="text-xl font-bold text-ink mt-0.5">
                  {chambers.filter((c) => c.status === "active").length}/{chambers.length}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-3.5 text-xs">
                <div className="text-muted">Vereadores c/ Acesso</div>
                <div className="text-xl font-bold text-ink mt-0.5">{totalCouncilorsWithLogin}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-3.5 text-xs">
                <div className="text-muted">Cobranças em Aberto</div>
                <div className="text-xl font-bold text-amber-600 mt-0.5">{pendingChargesCount}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-3.5 text-xs">
                <div className="text-muted">Pagamentos Confirmados</div>
                <div className="text-xl font-bold text-emerald-700 mt-0.5">
                  {allCharges.filter((c) => c.status === "paid").length}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="xl:col-span-7 border-[#176B52]/40 bg-[#176B52]/5">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#176B52]" />
                Dar Baixa Manual &amp; Liberar Acesso pelo ID do Pagamento
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleConfirmById} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs">
                <div className="sm:col-span-4">
                  <Input
                    label="ID do Pagamento *"
                    placeholder="Ex.: G360-2026-01001"
                    value={quickPayId}
                    onChange={(e) => setQuickPayId(e.target.value)}
                    required
                  />
                </div>
                <div className="sm:col-span-3">
                  <Input
                    label="Dias Liberados"
                    type="number"
                    min={1}
                    max={366}
                    value={quickPayDays}
                    onChange={(e) => setQuickPayDays(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-3">
                  <Input
                    label="Observação / Comprovante"
                    placeholder="PIX Itaú ok"
                    value={quickPayNote}
                    onChange={(e) => setQuickPayNote(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" variant="primary" size="sm" className="w-full" disabled={busy}>
                    Liberar
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        {loading ? (
          <SkeletonLoader count={6} />
        ) : chambers.length === 0 ? (
          <ErrorState
            title="Nenhuma Câmara Municipal cadastrada"
            message="Clique em '+ Nova Câmara Municipal' para iniciar o primeiro ambiente operacional."
            retryLabel="Atualizar"
            onRetry={() => void loadData()}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Lista Lateral de Câmaras */}
            <Card className="lg:col-span-4">
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#176B52]" />
                  Câmaras Municipais ({chambers.length})
                </CardTitle>
                <div className="pt-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={chamberSearch}
                      onChange={(e) => setChamberSearch(e.target.value)}
                      placeholder="Buscar cidade ou Câmara..."
                      className="w-full rounded-lg border border-line bg-paper pl-8 pr-2.5 py-1.5 text-xs text-ink"
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 max-h-[600px] overflow-y-auto text-xs">
                {filteredChambers.map((c) => {
                  const selected = c.organizationId === selectedChamberId;
                  return (
                    <button
                      key={c.organizationId}
                      type="button"
                      onClick={() => setSelectedChamberId(c.organizationId)}
                      className={`w-full text-left rounded-xl border p-3 transition cursor-pointer ${
                        selected
                          ? "border-[#176B52] bg-[#176B52]/10"
                          : "border-line hover:bg-paper/70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-bold text-ink line-clamp-1">{c.name}</div>
                        <Badge variant={c.status === "active" ? "green" : "red"}>
                          {c.status === "active" ? "Ativa" : "Suspensa"}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted mt-1">
                        {c.municipality}/{c.state} · {c.councilors.length}/{c.totalSeats} vereadores
                      </div>
                      <div className="text-[10px] text-muted mt-0.5 flex items-center justify-between">
                        <span>Plano: {c.planName}</span>
                        {c.subscriptionEndsAt && (
                          <span>Até {new Date(c.subscriptionEndsAt).toLocaleDateString("pt-BR")}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </CardContent>
            </Card>

            {/* Painel Operacional da Câmara Selecionada */}
            <div className="lg:col-span-8 space-y-4">
              {selectedChamber && (
                <>
                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-base">{selectedChamber.name}</CardTitle>
                            <Badge variant={selectedChamber.status === "active" ? "green" : "red"}>
                              {selectedChamber.status === "active" ? "Acesso Liberado" : "Acesso Suspenso"}
                            </Badge>
                          </div>
                          <div className="text-xs text-muted mt-1">
                            {selectedChamber.municipality}/{selectedChamber.state} · Slug:{" "}
                            <code className="font-mono">{selectedChamber.slug}</code> · Contato:{" "}
                            {selectedChamber.chamberContactEmail || "Não informado"}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={activeTab === "chamber" ? "primary" : "ghost"}
                            onClick={() => setActiveTab("chamber")}
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5 mr-1" /> Acessos &amp; Módulos
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={activeTab === "councilors" ? "primary" : "ghost"}
                            onClick={() => setActiveTab("councilors")}
                          >
                            <Users className="h-3.5 w-3.5 mr-1" /> Vereadores ({selectedChamber.councilors.length})
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={activeTab === "billing" ? "primary" : "ghost"}
                            onClick={() => setActiveTab("billing")}
                          >
                            <CreditCard className="h-3.5 w-3.5 mr-1" /> Cobranças ({selectedChamber.charges.length})
                          </Button>
                        </div>
                      </div>
                    </CardHeader>
                  </Card>

                  {/* ABA 1: CÂMARA, LIBERAÇÃO DE ACESSO E MÓDULOS */}
                  {activeTab === "chamber" && (
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-sm flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-[#176B52]" />
                          Configuração da Assinatura, Acessos e Módulos Contratados
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4 text-xs">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <Select
                            label="Status de Acesso no Sistema"
                            value={chamberConfigDraft.status}
                            onChange={(e) =>
                              setChamberConfigDraft({
                                ...chamberConfigDraft,
                                status: e.target.value as "active" | "suspended",
                              })
                            }
                            options={[
                              { value: "active", label: "Liberado (Ativo)" },
                              { value: "suspended", label: "Suspenso / Bloqueado" },
                            ]}
                          />
                          <Select
                            label="Plano Contratado"
                            value={chamberConfigDraft.planKey}
                            onChange={(e) =>
                              setChamberConfigDraft({ ...chamberConfigDraft, planKey: e.target.value })
                            }
                            options={plans.map((p) => ({
                              value: p.plan_key,
                              label: `${p.name} (${formatCurrencyBrl(p.price_cents)})`,
                            }))}
                          />
                          <Input
                            label="Validade / Vencimento Acesso"
                            type="date"
                            value={chamberConfigDraft.subscriptionEndsAt}
                            onChange={(e) =>
                              setChamberConfigDraft({
                                ...chamberConfigDraft,
                                subscriptionEndsAt: e.target.value,
                              })
                            }
                          />
                          <Input
                            label="Cadeiras na Câmara"
                            type="number"
                            min={5}
                            max={100}
                            value={chamberConfigDraft.totalSeats}
                            onChange={(e) =>
                              setChamberConfigDraft({
                                ...chamberConfigDraft,
                                totalSeats: e.target.value,
                              })
                            }
                          />
                        </div>

                        <div className="flex flex-wrap gap-4 border-t border-line pt-3">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={chamberConfigDraft.includeVice2}
                              onChange={(e) =>
                                setChamberConfigDraft({
                                  ...chamberConfigDraft,
                                  includeVice2: e.target.checked,
                                })
                              }
                              className="h-4 w-4 accent-[#176B52]"
                            />
                            <span>Mesa Diretora possui 2º Vice-Presidente</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={chamberConfigDraft.cascadeToCabinets}
                              onChange={(e) =>
                                setChamberConfigDraft({
                                  ...chamberConfigDraft,
                                  cascadeToCabinets: e.target.checked,
                                })
                              }
                              className="h-4 w-4 accent-[#176B52]"
                            />
                            <span>Aplicar liberação/suspensão também aos gabinetes individuais vinculados</span>
                          </label>
                        </div>

                        <div className="border-t border-line pt-3 space-y-2">
                          <div className="font-bold text-ink">
                            Módulos Autorizados para esta Câmara ({chamberConfigDraft.enabledModuleKeys.length}/{modules.length})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {modules.map((mod) => {
                              const checked = chamberConfigDraft.enabledModuleKeys.includes(mod.module_key);
                              return (
                                <label
                                  key={mod.id}
                                  className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer ${
                                    checked
                                      ? "border-[#176B52]/50 bg-[#176B52]/5"
                                      : "border-line bg-paper"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setChamberConfigDraft((prev) => ({
                                        ...prev,
                                        enabledModuleKeys: e.target.checked
                                          ? Array.from(new Set([...prev.enabledModuleKeys, mod.module_key]))
                                          : prev.enabledModuleKeys.filter((k) => k !== mod.module_key),
                                      }));
                                    }}
                                    className="h-4 w-4 accent-[#176B52] mt-0.5"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-semibold text-ink">{mod.name}</div>
                                    <div className="text-[10px] text-muted line-clamp-1">{mod.description}</div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex justify-end pt-2 border-t border-line">
                          <Button type="button" variant="primary" disabled={busy} onClick={() => void handleSaveChamberAccess()}>
                            <CheckCircle2 className="h-4 w-4 mr-1.5" />
                            {busy ? "Salvando..." : "Salvar & Sincronizar Acessos"}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )}

                  {/* ABA 2: VEREADORES VINCULADOS & ENVIO DE CREDENCIAIS */}
                  {activeTab === "councilors" && (
                    <Card>
                      <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <CardTitle className="text-sm flex items-center gap-2">
                            <Users className="h-4 w-4 text-[#176B52]" />
                            Vereadores Vinculados a {selectedChamber.name}
                          </CardTitle>
                          <Button
                            type="button"
                            size="sm"
                            variant="primary"
                            onClick={() => setIsNewCouncilorOpen(true)}
                          >
                            <UserPlus className="h-4 w-4 mr-1" /> Cadastrar &amp; Enviar Acesso
                          </Button>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-3 text-xs">
                        {selectedChamber.councilors.length === 0 ? (
                          <EmptyState
                            icon={<Users className="h-8 w-8 text-muted" />}
                            title="Nenhum vereador vinculado ainda"
                            description="Cadastre o primeiro vereador desta Câmara já gerando login, gabinete e link de acesso."
                            actionLabel="Cadastrar Vereador"
                            onAction={() => setIsNewCouncilorOpen(true)}
                          />
                        ) : (
                          <div className="space-y-2">
                            {selectedChamber.councilors.map((v) => (
                              <div
                                key={v.id}
                                className="rounded-xl border border-line bg-paper p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="space-y-0.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-bold text-ink">
                                      {v.seatNumber ? `#${v.seatNumber} · ` : ""}
                                      {v.parliamentaryName}
                                    </span>
                                    {v.party && <Badge variant="neutral">{v.party}</Badge>}
                                    {v.isPresident && <Badge variant="amber">Presidente</Badge>}
                                    <Badge variant={v.isVotingActive ? "green" : "red"}>
                                      {v.isVotingActive ? "Acesso Ativo" : "Suspenso"}
                                    </Badge>
                                  </div>
                                  <div className="text-[11px] text-muted truncate">
                                    Login: <strong className="text-ink">{v.loginEmail || "Sem e-mail vinculado"}</strong>
                                    {v.cabinetName ? ` · Gabinete: ${v.cabinetName}` : " · Sem gabinete individual"}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={async () => {
                                      setBusy(true);
                                      setError(null);
                                      try {
                                        const res = await resetAndSendCouncilorCredentialsAction(
                                          selectedChamber.organizationId,
                                          v.id,
                                          { sendEmail: true }
                                        );
                                        if (!res.success || !res.accessPacket) {
                                          setError(res.error || "Erro ao gerar acesso.");
                                          return;
                                        }
                                        setAccessPacketModal({
                                          ...res.accessPacket,
                                          emailSent: res.emailResult.sent,
                                          emailNotice: res.emailResult.sent
                                            ? "Novo acesso enviado ao e-mail do parlamentar!"
                                            : "Copie os dados de acesso gerados e envie por WhatsApp ou e-mail.",
                                        });
                                        await loadData();
                                      } finally {
                                        setBusy(false);
                                      }
                                    }}
                                  >
                                    <KeyRound className="h-3.5 w-3.5 mr-1" /> Gerar &amp; Enviar Acesso
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={v.isVotingActive ? "ghost" : "primary"}
                                    disabled={busy}
                                    onClick={async () => {
                                      setBusy(true);
                                      try {
                                        const res = await toggleCouncilorAccessFromControlCenterAction(
                                          selectedChamber.organizationId,
                                          v.id,
                                          v.isVotingActive ? "suspend" : "activate"
                                        );
                                        if (!res.success) setError(res.error || "Erro ao alterar status.");
                                        else {
                                          setFeedback(
                                            v.isVotingActive
                                              ? `Acesso de ${v.parliamentaryName} suspenso.`
                                              : `Acesso de ${v.parliamentaryName} liberado.`
                                          );
                                          await loadData();
                                        }
                                      } finally {
                                        setBusy(false);
                                      }
                                    }}
                                  >
                                    <Power className="h-3.5 w-3.5 mr-1" />
                                    {v.isVotingActive ? "Suspender" : "Liberar"}
                                  </Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  )}

                  {/* ABA 3: COBRANÇA MANUAL POR ID (PIX & BOLETO) */}
                  {activeTab === "billing" && (
                    <div className="space-y-4">
                      <Card>
                        <CardHeader>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <CardTitle className="text-sm flex items-center gap-2">
                              <QrCode className="h-4 w-4 text-[#176B52]" />
                              Gerar Cobrança Manual por ID (PIX / Boleto)
                            </CardTitle>
                            <Badge variant={billingSettings?.pix_key ? "green" : "amber"}>
                              {billingSettings?.pix_key
                                ? `PIX: ${billingSettings.pix_key}`
                                : "Configure sua Chave PIX acima"}
                            </Badge>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <form onSubmit={handleCreateCharge} className="space-y-3 text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <Input
                                label="Competência *"
                                placeholder="2026-12"
                                value={chargeForm.referenceMonth}
                                onChange={(e) =>
                                  setChargeForm({ ...chargeForm, referenceMonth: e.target.value })
                                }
                                required
                              />
                              <Input
                                label="Valor (R$) *"
                                placeholder="3900.00"
                                value={chargeForm.amountReais}
                                onChange={(e) =>
                                  setChargeForm({ ...chargeForm, amountReais: e.target.value })
                                }
                                required
                              />
                              <Input
                                label="Vencimento *"
                                type="date"
                                value={chargeForm.dueDate}
                                onChange={(e) =>
                                  setChargeForm({ ...chargeForm, dueDate: e.target.value })
                                }
                                required
                              />
                              <Select
                                label="Forma de Pagamento"
                                value={chargeForm.paymentMethod}
                                onChange={(e) =>
                                  setChargeForm({
                                    ...chargeForm,
                                    paymentMethod: e.target.value as "pix" | "boleto" | "pix_e_boleto",
                                  })
                                }
                                options={[
                                  { value: "pix_e_boleto", label: "PIX + Boleto Manual" },
                                  { value: "pix", label: "Somente PIX Copia e Cola" },
                                  { value: "boleto", label: "Somente Boleto" },
                                ]}
                              />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <Input
                                label="E-mail da Câmara para Envio *"
                                type="email"
                                value={chargeForm.chamberEmail}
                                onChange={(e) =>
                                  setChargeForm({ ...chargeForm, chamberEmail: e.target.value })
                                }
                                required
                              />
                              <Input
                                label="Descrição na Fatura *"
                                value={chargeForm.description}
                                onChange={(e) =>
                                  setChargeForm({ ...chargeForm, description: e.target.value })
                                }
                                required
                              />
                            </div>
                            {chargeForm.paymentMethod !== "pix" && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <Input
                                  label="Linha Digitável do Boleto (opcional)"
                                  placeholder="00190.00009 ..."
                                  value={chargeForm.boletoDigitableLine}
                                  onChange={(e) =>
                                    setChargeForm({
                                      ...chargeForm,
                                      boletoDigitableLine: e.target.value,
                                    })
                                  }
                                />
                                <Input
                                  label="Link PDF do Boleto (opcional)"
                                  placeholder="https://..."
                                  value={chargeForm.boletoUrl}
                                  onChange={(e) =>
                                    setChargeForm({ ...chargeForm, boletoUrl: e.target.value })
                                  }
                                />
                              </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={chargeForm.sendEmailNow}
                                  onChange={(e) =>
                                    setChargeForm({ ...chargeForm, sendEmailNow: e.target.checked })
                                  }
                                  className="h-4 w-4 accent-[#176B52]"
                                />
                                <span>Enviar cobrança para o e-mail da Câmara ao gerar</span>
                              </label>
                              <Button type="submit" variant="primary" disabled={busy}>
                                <Send className="h-3.5 w-3.5 mr-1.5" />
                                {busy ? "Gerando..." : "Gerar Cobrança c/ ID Único"}
                              </Button>
                            </div>
                          </form>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader>
                          <CardTitle className="text-sm">
                            Histórico de Cobranças ({selectedChamber.charges.length})
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-2.5 text-xs">
                          {selectedChamber.charges.length === 0 ? (
                            <p className="text-muted">Nenhuma cobrança gerada para esta Câmara ainda.</p>
                          ) : (
                            selectedChamber.charges.map((ch) => {
                              const st = CHARGE_STATUS_BADGE[ch.status];
                              return (
                                <div
                                  key={ch.id}
                                  className="rounded-xl border border-line bg-paper p-3 space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <code className="font-mono font-bold text-ink bg-mint/20 px-2 py-0.5 rounded border border-green/30">
                                        {ch.payment_id_code}
                                      </code>
                                      <Badge variant={st.variant}>{st.label}</Badge>
                                      <span className="font-bold text-ink">
                                        {formatCurrencyBrl(ch.amount_cents)}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-muted">
                                      Venc.: {new Date(`${ch.due_date}T12:00:00Z`).toLocaleDateString("pt-BR")} ·{" "}
                                      {ch.chamber_email}
                                    </div>
                                  </div>
                                  <div className="text-muted">{ch.description} ({ch.reference_month})</div>
                                  {ch.pix_payload_emv && (
                                    <div className="flex items-center gap-2 bg-card border border-line rounded-lg px-2.5 py-1.5">
                                      <code className="text-[10px] font-mono truncate flex-1 text-ink">
                                        PIX: {ch.pix_payload_emv}
                                      </code>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                          void handleCopyText(ch.pix_payload_emv!, "Código PIX Copia e Cola")
                                        }
                                      >
                                        <Copy className="h-3.5 w-3.5 mr-1" /> PIX
                                      </Button>
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={async () => {
                                        setBusy(true);
                                        try {
                                          const res = await sendManualBillingChargeEmailAction(ch.id);
                                          if (!res.success) {
                                            setError(res.error || "Erro ao preparar envio.");
                                            return;
                                          }
                                          setCopyPreviewModal({
                                            title: `Cobrança ${ch.payment_id_code}`,
                                            text: res.copyableText,
                                            pixEmv: ch.pix_payload_emv,
                                          });
                                          setFeedback(
                                            res.emailResult.sent
                                              ? `E-mail reenviado para ${ch.chamber_email}!`
                                              : "Dados prontos para copiar e enviar para a Câmara."
                                          );
                                          await loadData();
                                        } finally {
                                          setBusy(false);
                                        }
                                      }}
                                    >
                                      <Mail className="h-3.5 w-3.5 mr-1" /> Enviar p/ E-mail / Copiar
                                    </Button>
                                    {ch.status !== "paid" && ch.status !== "cancelled" && (
                                      <>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="primary"
                                          disabled={busy}
                                          onClick={async () => {
                                            setBusy(true);
                                            try {
                                              const res = await confirmManualBillingPaymentByIdAction(
                                                ch.payment_id_code
                                              );
                                              if (!res.success) setError(res.error || "Erro ao dar baixa.");
                                              else {
                                                setFeedback(
                                                  `Pagamento ${ch.payment_id_code} confirmado e acesso liberado!`
                                                );
                                                await loadData();
                                              }
                                            } finally {
                                              setBusy(false);
                                            }
                                          }}
                                        >
                                          <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Confirmar Pago
                                        </Button>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          disabled={busy}
                                          onClick={async () => {
                                            setBusy(true);
                                            try {
                                              await updateManualChargeStatusAction(ch.id, "cancelled");
                                              await loadData();
                                            } finally {
                                              setBusy(false);
                                            }
                                          }}
                                        >
                                          Cancelar
                                        </Button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </CardContent>
                      </Card>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MODAL NOVA CÂMARA MUNICIPAL */}
      <Modal
        isOpen={isNewChamberOpen}
        onClose={() => setIsNewChamberOpen(false)}
        title="Cadastrar Nova Câmara Municipal"
        description="Provisiona Câmara, Legislatura, Governança, Módulos e primeiro acesso presidencial."
        size="lg"
      >
        <form onSubmit={handleCreateChamber} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nome Oficial da Câmara *"
              placeholder="Câmara Municipal de Bonito de Minas"
              value={newChamberForm.name}
              onChange={(e) => {
                const name = e.target.value;
                const autoSlug = name
                  .normalize("NFD")
                  .replace(/[\u0300-\u036f]/g, "")
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-+|-+$/g, "");
                setNewChamberForm((p) => ({ ...p, name, slug: p.slug || autoSlug }));
              }}
              required
            />
            <Input
              label="Slug Único *"
              placeholder="camara-bonito-de-minas"
              value={newChamberForm.slug}
              onChange={(e) => setNewChamberForm({ ...newChamberForm, slug: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Município *"
              value={newChamberForm.municipality}
              onChange={(e) => setNewChamberForm({ ...newChamberForm, municipality: e.target.value })}
              required
            />
            <Input
              label="UF *"
              maxLength={4}
              value={newChamberForm.state}
              onChange={(e) => setNewChamberForm({ ...newChamberForm, state: e.target.value })}
              required
            />
            <Input
              label="Cadeiras"
              type="number"
              min={5}
              max={100}
              value={newChamberForm.totalSeats}
              onChange={(e) => setNewChamberForm({ ...newChamberForm, totalSeats: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Responsável Administrativo *"
              value={newChamberForm.contactName}
              onChange={(e) => setNewChamberForm({ ...newChamberForm, contactName: e.target.value })}
              required
            />
            <Input
              label="E-mail da Câmara (Cobrança/Aviso) *"
              type="email"
              value={newChamberForm.contactEmail}
              onChange={(e) => setNewChamberForm({ ...newChamberForm, contactEmail: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="E-mail Login Presidência / Mesa *"
              type="email"
              value={newChamberForm.presidentEmail}
              onChange={(e) =>
                setNewChamberForm({ ...newChamberForm, presidentEmail: e.target.value })
              }
              required
            />
            <Input
              label="Senha Inicial (mín. 8 caracteres) *"
              type="password"
              value={newChamberForm.presidentPassword}
              onChange={(e) =>
                setNewChamberForm({ ...newChamberForm, presidentPassword: e.target.value })
              }
              required
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={newChamberForm.includeVice2}
              onChange={(e) =>
                setNewChamberForm({ ...newChamberForm, includeVice2: e.target.checked })
              }
              className="h-4 w-4 accent-[#176B52]"
            />
            <span>Habilitar cargo de 2º Vice-Presidente na Mesa Diretora</span>
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsNewChamberOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Provisionando..." : "Criar Câmara Municipal"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL CADASTRAR VEREADOR VINCULADO */}
      <Modal
        isOpen={isNewCouncilorOpen}
        onClose={() => setIsNewCouncilorOpen(false)}
        title={`Novo Vereador — ${selectedChamber?.name || ""}`}
        description="Cria o vínculo na Câmara, gabinete individual (opcional) e gera o acesso imediato."
      >
        <form onSubmit={handleCreateCouncilor} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nome Completo *"
              value={newCouncilorForm.fullName}
              onChange={(e) =>
                setNewCouncilorForm({ ...newCouncilorForm, fullName: e.target.value })
              }
              required
            />
            <Input
              label="Nome Parlamentar (Telão) *"
              value={newCouncilorForm.parliamentaryName}
              onChange={(e) =>
                setNewCouncilorForm({ ...newCouncilorForm, parliamentaryName: e.target.value })
              }
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Partido"
              placeholder="Ex.: PSD"
              value={newCouncilorForm.party}
              onChange={(e) => setNewCouncilorForm({ ...newCouncilorForm, party: e.target.value })}
            />
            <Input
              label="Nº da Cadeira"
              type="number"
              min={1}
              max={100}
              value={newCouncilorForm.seatNumber}
              onChange={(e) =>
                setNewCouncilorForm({ ...newCouncilorForm, seatNumber: e.target.value })
              }
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="E-mail de Login *"
              type="email"
              value={newCouncilorForm.loginEmail}
              onChange={(e) =>
                setNewCouncilorForm({ ...newCouncilorForm, loginEmail: e.target.value })
              }
              required
            />
            <Input
              label="Senha Inicial (vazio = gerar segura)"
              value={newCouncilorForm.password}
              onChange={(e) =>
                setNewCouncilorForm({ ...newCouncilorForm, password: e.target.value })
              }
            />
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={newCouncilorForm.createIndividualCabinet}
                onChange={(e) =>
                  setNewCouncilorForm({
                    ...newCouncilorForm,
                    createIndividualCabinet: e.target.checked,
                  })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
              <span>Criar também o Gabinete Individual do vereador vinculado à Câmara</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={newCouncilorForm.sendEmail}
                onChange={(e) =>
                  setNewCouncilorForm({ ...newCouncilorForm, sendEmail: e.target.checked })
                }
                className="h-4 w-4 accent-[#176B52]"
              />
              <span>Tentar envio automático de credenciais por e-mail</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsNewCouncilorOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Criando..." : "Criar Vereador & Gerar Acesso"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL CARTÃO DE CREDENCIAIS GERADO (USO ÚNICO) */}
      <Modal
        isOpen={Boolean(accessPacketModal)}
        onClose={() => setAccessPacketModal(null)}
        title={`Acesso Gerado — ${accessPacketModal?.councilorName || ""}`}
        description={accessPacketModal?.emailNotice}
      >
        {accessPacketModal && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-line bg-paper p-3 space-y-1.5">
              <div>
                <strong>Portal:</strong> <code>{accessPacketModal.loginUrl}</code>
              </div>
              <div>
                <strong>E-mail:</strong> <code>{accessPacketModal.loginEmail}</code>
              </div>
              <div>
                <strong>Senha Gerada (exibida apenas agora):</strong>{" "}
                <code className="font-bold text-ink">{accessPacketModal.temporaryPassword}</code>
              </div>
            </div>
            <Textarea label="Mensagem pronta para WhatsApp / E-mail" rows={6} value={accessPacketModal.copyableText} readOnly />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="primary"
                onClick={() => void handleCopyText(accessPacketModal.copyableText, "Acesso do vereador")}
              >
                <Copy className="h-3.5 w-3.5 mr-1" /> Copiar Mensagem Completa
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAccessPacketModal(null)}>
                Fechar
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL CONFIGURAR CHAVE PIX & DADOS DA PLATAFORMA */}
      <Modal
        isOpen={isBillingSettingsOpen}
        onClose={() => setIsBillingSettingsOpen(false)}
        title="Dados de Recebimento Manual (PIX & Boleto)"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const res = await savePlatformBillingSettingsAction(pixForm);
              if (!res.success) setError(res.error || "Erro ao salvar.");
              else {
                setIsBillingSettingsOpen(false);
                setFeedback("Chave PIX e dados de recebimento salvos!");
                await loadData();
              }
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Tipo de Chave PIX"
              value={pixForm.pixKeyType}
              onChange={(e) =>
                setPixForm({
                  ...pixForm,
                  pixKeyType: e.target.value as ControlCenterPlatformSettings["pix_key_type"],
                })
              }
              options={[
                { value: "cnpj", label: "CNPJ" },
                { value: "cpf", label: "CPF" },
                { value: "email", label: "E-mail" },
                { value: "telefone", label: "Telefone" },
                { value: "aleatoria", label: "Chave Aleatória (EVP)" },
              ]}
            />
            <Input
              label="Chave PIX Oficial *"
              placeholder="CNPJ, e-mail, celular ou EVP..."
              value={pixForm.pixKey}
              onChange={(e) => setPixForm({ ...pixForm, pixKey: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nome do Favorecido *"
              value={pixForm.beneficiaryName}
              onChange={(e) => setPixForm({ ...pixForm, beneficiaryName: e.target.value })}
              required
            />
            <Input
              label="Cidade do Recebedor (SEM ACENTO) *"
              value={pixForm.beneficiaryCity}
              onChange={(e) => setPixForm({ ...pixForm, beneficiaryCity: e.target.value })}
              required
            />
          </div>
          <Textarea
            label="Instruções Padrão das Faturas"
            rows={2}
            value={pixForm.defaultBoletoInstructions}
            onChange={(e) =>
              setPixForm({ ...pixForm, defaultBoletoInstructions: e.target.value })
            }
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsBillingSettingsOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Salvar Dados PIX
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL CÓPIA DA COBRANÇA PIX/BOLETO */}
      <Modal
        isOpen={Boolean(copyPreviewModal)}
        onClose={() => setCopyPreviewModal(null)}
        title={copyPreviewModal?.title || "Cobrança"}
      >
        {copyPreviewModal && (
          <div className="space-y-3 text-xs">
            <Textarea label="Resumo pronto para enviar à Câmara" rows={8} value={copyPreviewModal.text} readOnly />
            <div className="flex flex-wrap justify-end gap-2">
              {copyPreviewModal.pixEmv && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleCopyText(copyPreviewModal.pixEmv!, "PIX Copia e Cola")}
                >
                  <Copy className="h-3.5 w-3.5 mr-1" /> Copiar Só PIX EMV
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                onClick={() => void handleCopyText(copyPreviewModal.text, "Fatura completa")}
              >
                <Copy className="h-3.5 w-3.5 mr-1" /> Copiar Fatura Completa
              </Button>
              <Button type="button" variant="ghost" onClick={() => setCopyPreviewModal(null)}>
                Fechar
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </MasterShell>
  );
}
