"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import { uploadCabinetAsset } from "../../../lib/supabase/storage";
import {
  assignCouncilorAdvisorAction,
  createChamberLegislatureAction,
  deleteChamberLegislatureAction,
  deleteOrArchiveMesaTermAction,
  getChamberGovernanceOverviewAction,
  registerChamberCouncilorAction,
  removeCouncilorAdvisorAction,
  revealCouncilorCpfAction,
  softDeleteChamberCouncilorAction,
  updateChamberCouncilorAction,
  updateChamberGovernanceConfigAction,
  updateChamberLegislatureAction,
  upsertChamberMesaTermAction,
  type ChamberAdvisorRow,
} from "../../../lib/actions/chamber-governance";
import {
  ALL_MESA_ROLE_OPTIONS,
  buildLegislatureTermPeriods,
  parseTermPeriodBounds,
  resolveChamberMesaRoles,
} from "../../../lib/legislative/plenary-rules";
import {
  isValidBrazilianCpf,
  normalizeCabinetSlug,
  stripCpfDigits,
  type ChamberCouncilor,
  type ChamberGovernanceContext,
  type ChamberLegislature,
  type ChamberMandateStatus,
  type ChamberMesaRole,
  type ChamberMesaRoleConfig,
  type ChamberMesaTerm,
  type ChamberMesaTermStatus,
} from "@gabinete360/types";
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  NoticeBanner,
  ResponsiveTable,
  Select,
  SkeletonLoader,
  Textarea,
} from "@gabinete360/ui";
import {
  Archive,
  Building2,
  CalendarClock,
  Camera,
  ChevronLeft,
  ChevronRight,
  Crown,
  Edit2,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";

const MANDATE_STATUS_LABELS: Record<ChamberMandateStatus, string> = {
  titular: "Titular",
  suplente_exercicio: "Suplente em Exercício",
  licenciado: "Licenciado",
  afastado: "Afastado",
  extinto: "Extinto",
};

const INITIAL_NEW_FORM = {
  fullName: "",
  parliamentaryName: "",
  party: "",
  birthDate: "",
  registrationNumber: "",
  cpf: "",
  hideCpfLgpd: true,
  avatarUrl: "",
  seatNumber: "",
  mandateStatus: "titular" as ChamberMandateStatus,
  replacedCouncilorId: "",
  joinedOn: "2025-01-01",
  isVotingActive: true,
  phone: "",
  institutionalEmail: "",
  officeRoom: "",
  bio: "",
  instagram: "",
  website: "",
  email: "",
  password: "",
  cabinetMode: "create_new" as "none" | "link_existing" | "create_new",
  cabinetOrganizationId: "",
  newCabinetName: "",
  newCabinetSlug: "",
  newCabinetPlanKey: "pro" as "basic" | "pro" | "premium",
  newCabinetPortalEnabled: true,
};

export default function ChamberVereadoresPage() {
  const { organization } = useOrganization();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [context, setContext] = useState<ChamberGovernanceContext | null>(null);
  const [legislatures, setLegislatures] = useState<ChamberLegislature[]>([]);
  const [councilors, setCouncilors] = useState<ChamberCouncilor[]>([]);
  const [freeSeats, setFreeSeats] = useState<number[]>([]);
  const [mesaTerms, setMesaTerms] = useState<ChamberMesaTerm[]>([]);
  const [linkedCabinets, setLinkedCabinets] = useState<
    Array<{
      id: string;
      name: string;
      slug: string;
      parliamentarian_name: string | null;
      status: string;
      portal_slug?: string | null;
      portal_enabled?: boolean;
    }>
  >([]);
  const [advisors, setAdvisors] = useState<ChamberAdvisorRow[]>([]);

  const [selectedBiennium, setSelectedBiennium] = useState<string>("2027-2028");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [slugTouched, setSlugTouched] = useState(false);

  const [editingCouncilor, setEditingCouncilor] = useState<ChamberCouncilor | null>(null);
  const [editTab, setEditTab] = useState<"profile" | "mandate">("profile");
  const [revealedCpf, setRevealedCpf] = useState<string | null>(null);
  const [revealingCpf, setRevealingCpf] = useState(false);

  const [isMesaModalOpen, setIsMesaModalOpen] = useState(false);
  const [isGovConfigModalOpen, setIsGovConfigModalOpen] = useState(false);
  const [isAdvisorModalOpen, setIsAdvisorModalOpen] = useState(false);
  const [deleteCouncilorTarget, setDeleteCouncilorTarget] = useState<ChamberCouncilor | null>(null);
  const [deleteCouncilorReason, setDeleteCouncilorReason] = useState("");
  const [mesaTermActionTarget, setMesaTermActionTarget] = useState<{
    term: ChamberMesaTerm;
    mode: "interrupt" | "soft_delete";
  } | null>(null);
  const [mesaTermActionReason, setMesaTermActionReason] = useState("");
  const [isLegislaturesModalOpen, setIsLegislaturesModalOpen] = useState(false);
  const [legForm, setLegForm] = useState({
    id: "",
    name: "",
    startsOn: "2025-01-01",
    endsOn: "2028-12-31",
    totalSeats: "15",
    isCurrent: false,
  });
  const [govConfigForm, setGovConfigForm] = useState({
    legislatureName: "Legislatura 2025–2028",
    startsOn: "2025-01-01",
    endsOn: "2028-12-31",
    totalSeats: "15",
    mesaTermYears: "2" as "1" | "2",
    allowMesaReelection: false,
    lomCitationLabel: "Lei Orgânica Municipal",
    riCitationLabel: "Regimento Interno da Câmara",
    commissionsText: "",
    districtsText: "",
    roles: ALL_MESA_ROLE_OPTIONS.map((opt, idx) => ({
      key: opt.key,
      label: opt.defaultLabel,
      active: idx < 5,
      sort_order: idx + 1,
      required: opt.required,
    })) as ChamberMesaRoleConfig[],
  });
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [newForm, setNewForm] = useState(INITIAL_NEW_FORM);

  const [editForm, setEditForm] = useState({
    fullName: "",
    parliamentaryName: "",
    seatNumber: "",
    party: "",
    birthDate: "",
    registrationNumber: "",
    cpf: "",
    hideCpfLgpd: true,
    avatarUrl: "",
    phone: "",
    institutionalEmail: "",
    officeRoom: "",
    bio: "",
    instagram: "",
    website: "",
    mandateStatus: "titular" as ChamberMandateStatus,
    replacedCouncilorId: "",
    statusReason: "",
    endedOn: "",
    isVotingActive: true,
    loginEmail: "",
    cabinetOrganizationId: "",
    newPassword: "",
  });

  const [mesaForm, setMesaForm] = useState({
    councilorId: "",
    biennium: "2027-2028",
    mesaRole: "presidente" as ChamberMesaRole,
    startsOn: "2027-01-01",
    endsOn: "2028-12-31",
    status: "scheduled" as ChamberMesaTermStatus,
    notes: "",
  });

  const [advisorForm, setAdvisorForm] = useState({
    targetOrganizationId: "",
    fullName: "",
    email: "",
    roleTitle: "Assessor(a) Parlamentar",
    phone: "",
    password: "",
  });

  const loadData = useCallback(async () => {
    if (!organization?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getChamberGovernanceOverviewAction(organization.id);
      if (!res.success) {
        setError(res.error || "Não foi possível carregar os dados da Câmara Municipal.");
        return;
      }
      setContext(res.context ?? null);
      setLegislatures(res.legislatures ?? []);
      setCouncilors(res.councilors ?? []);
      setFreeSeats(res.freeSeats ?? []);
      setMesaTerms(res.mesaTerms ?? []);
      setLinkedCabinets(res.linkedCabinets ?? []);
      setAdvisors(res.advisors ?? []);
    } finally {
      setLoading(false);
    }
  }, [organization?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const totalSeats = context?.legislature?.total_seats ?? 15;
  const activeVoters = councilors.filter((c) => c.is_voting_active).length;
  const govConfig = context?.governance_config ?? null;
  const activeMesaRoles = useMemo(
    () => resolveChamberMesaRoles(govConfig),
    [govConfig]
  );
  const termPeriods = useMemo(
    () =>
      buildLegislatureTermPeriods(
        context?.legislature?.starts_on,
        context?.legislature?.ends_on,
        govConfig?.mesa_term_years ?? 2
      ),
    [context?.legislature?.starts_on, context?.legislature?.ends_on, govConfig?.mesa_term_years]
  );
  const effectiveSelectedPeriod = termPeriods.includes(selectedBiennium)
    ? selectedBiennium
    : termPeriods[termPeriods.length - 1] || "2027-2028";
  const mesaTermsForBiennium = mesaTerms.filter((t) => t.biennium === effectiveSelectedPeriod);
  const councilorMap = useMemo(() => new Map(councilors.map((c) => [c.id, c])), [councilors]);
  const seatOccupantMap = useMemo(() => {
    const map = new Map<number, ChamberCouncilor>();
    for (const c of councilors) {
      if (c.seat_number) map.set(c.seat_number, c);
    }
    return map;
  }, [councilors]);
  const canManage = Boolean(context?.caller_can_manage_chamber);

  const handleOpenNewModal = () => {
    setModalError(null);
    setWizardStep(1);
    setSlugTouched(false);
    setNewForm({
      ...INITIAL_NEW_FORM,
      seatNumber: freeSeats[0] ? String(freeSeats[0]) : "",
    });
    setIsNewModalOpen(true);
  };

  const handlePhotoUpload = async (
    file: File | undefined,
    mode: "new" | "edit"
  ) => {
    if (!file || !organization?.id) return;
    setUploadingPhoto(true);
    setModalError(null);
    try {
      const up = await uploadCabinetAsset(file, organization.id, "avatars");
      if (!up.success || !up.url) {
        setModalError(up.error || "Falha ao enviar a foto oficial.");
        return;
      }
      if (mode === "new") {
        setNewForm((prev) => ({ ...prev, avatarUrl: up.url || "" }));
      } else {
        setEditForm((prev) => ({ ...prev, avatarUrl: up.url || "" }));
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const validateWizardStep = (step: 1 | 2 | 3 | 4): string | null => {
    if (step === 1) {
      if (newForm.fullName.trim().length < 3) return "Informe o nome civil completo (mín. 3 caracteres).";
      if (newForm.parliamentaryName.trim().length < 2) return "Informe o nome parlamentar para o Telão.";
      const cpfDigits = stripCpfDigits(newForm.cpf);
      if (cpfDigits && !isValidBrazilianCpf(cpfDigits)) {
        return "O CPF informado possui dígitos inválidos.";
      }
    }
    if (step === 2 && newForm.seatNumber.trim()) {
      const n = Number(newForm.seatNumber.trim());
      const existing = seatOccupantMap.get(n);
      if (existing) {
        return `A cadeira #${String(n).padStart(2, "0")} já pertence a ${existing.parliamentary_name}. Selecione uma cadeira livre.`;
      }
    }
    if (step === 4 && newForm.cabinetMode === "create_new") {
      const cleanSlug = normalizeCabinetSlug(newForm.newCabinetSlug || newForm.parliamentaryName);
      if (cleanSlug.length < 3) return "Informe um identificador (slug) válido com pelo menos 3 caracteres para o gabinete.";
    }
    return null;
  };

  const handleNextStep = () => {
    const err = validateWizardStep(wizardStep);
    if (err) {
      setModalError(err);
      return;
    }
    setModalError(null);
    if (wizardStep === 1 && newForm.cabinetMode === "create_new" && !slugTouched) {
      const baseSlug = normalizeCabinetSlug(`gabinete-${newForm.parliamentaryName || newForm.fullName}`);
      setNewForm((prev) => ({
        ...prev,
        newCabinetName: prev.newCabinetName || `Gabinete ${prev.parliamentaryName || prev.fullName}`,
        newCabinetSlug: baseSlug,
      }));
    }
    setWizardStep((prev) => (prev < 4 ? ((prev + 1) as 1 | 2 | 3 | 4) : 4));
  };

  const handleRegisterCouncilor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wizardStep < 4) {
      handleNextStep();
      return;
    }
    if (!organization?.id) return;
    for (const st of [1, 2, 4] as const) {
      const err = validateWizardStep(st);
      if (err) {
        setWizardStep(st);
        setModalError(err);
        return;
      }
    }
    setSaving(true);
    setModalError(null);
    try {
      const seat = newForm.seatNumber.trim() ? Number(newForm.seatNumber.trim()) : null;
      const res = await registerChamberCouncilorAction(organization.id, {
        legislatureId: context?.legislature?.id,
        fullName: newForm.fullName,
        parliamentaryName: newForm.parliamentaryName,
        party: newForm.party || null,
        seatNumber: seat && Number.isFinite(seat) ? seat : null,
        birthDate: newForm.birthDate || null,
        joinedOn: newForm.joinedOn || null,
        mandateStatus: newForm.mandateStatus,
        isVotingActive: newForm.isVotingActive,
        replacedCouncilorId: newForm.replacedCouncilorId || null,
        avatarUrl: newForm.avatarUrl || null,
        registrationNumber: newForm.registrationNumber || null,
        cpf: newForm.cpf || null,
        hideCpfLgpd: newForm.hideCpfLgpd,
        phone: newForm.phone || null,
        institutionalEmail: newForm.institutionalEmail || null,
        officeRoom: newForm.officeRoom || null,
        bio: newForm.bio || null,
        socialLinks: {
          ...(newForm.instagram.trim() ? { instagram: newForm.instagram.trim() } : {}),
          ...(newForm.website.trim() ? { website: newForm.website.trim() } : {}),
        },
        email: newForm.email || null,
        password: newForm.password || null,
        cabinetMode: newForm.cabinetMode,
        cabinetOrganizationId: newForm.cabinetOrganizationId || null,
        newCabinetName: newForm.newCabinetName || null,
        newCabinetSlug: newForm.newCabinetSlug || null,
        newCabinetPlanKey: newForm.newCabinetPlanKey,
        newCabinetPortalEnabled: newForm.newCabinetPortalEnabled,
      });
      if (!res.success) {
        setModalError(res.error || "Não foi possível cadastrar o vereador.");
        return;
      }
      setIsNewModalOpen(false);
      setSuccess(
        res.provisionedCabinetId
          ? "Vereador cadastrado, gabinete individual provisionado e sincronizado com o Painel Master!"
          : "Vereador cadastrado e vinculado à Câmara Municipal com sucesso."
      );
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleOpenEdit = (c: ChamberCouncilor) => {
    setModalError(null);
    setRevealedCpf(null);
    setEditTab("profile");
    setEditingCouncilor(c);
    setEditForm({
      fullName: c.full_name,
      parliamentaryName: c.parliamentary_name,
      seatNumber: c.seat_number ? String(c.seat_number) : "",
      party: c.party || "",
      birthDate: c.birth_date || "",
      registrationNumber: c.registration_number || "",
      cpf: "",
      hideCpfLgpd: c.hide_cpf_lgpd ?? true,
      avatarUrl: c.avatar_url || "",
      phone: c.phone || "",
      institutionalEmail: c.institutional_email || "",
      officeRoom: c.office_room || "",
      bio: c.bio || "",
      instagram: c.social_links?.instagram || "",
      website: c.social_links?.website || "",
      mandateStatus: c.mandate_status,
      replacedCouncilorId: c.replaced_councilor_id || "",
      statusReason: c.status_reason || "",
      endedOn: c.ended_on || "",
      isVotingActive: c.is_voting_active,
      loginEmail: c.login_email || "",
      cabinetOrganizationId: c.cabinet_organization_id || "",
      newPassword: "",
    });
  };

  const handleRevealCpf = async () => {
    if (!organization?.id || !editingCouncilor) return;
    setRevealingCpf(true);
    setModalError(null);
    try {
      const res = await revealCouncilorCpfAction(organization.id, editingCouncilor.id);
      if (!res.success || !res.cpf) {
        setModalError(res.error || "Não foi possível revelar o CPF.");
        return;
      }
      setRevealedCpf(res.cpf);
    } finally {
      setRevealingCpf(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !editingCouncilor) return;
    const cpfDigits = stripCpfDigits(editForm.cpf);
    if (cpfDigits && !isValidBrazilianCpf(cpfDigits)) {
      setModalError("O novo CPF informado é inválido.");
      return;
    }
    setSaving(true);
    setModalError(null);
    try {
      const seat = editForm.seatNumber.trim() ? Number(editForm.seatNumber.trim()) : null;
      const res = await updateChamberCouncilorAction(organization.id, editingCouncilor.id, {
        fullName: editForm.fullName,
        parliamentaryName: editForm.parliamentaryName,
        seatNumber: seat && Number.isFinite(seat) ? seat : null,
        party: editForm.party,
        birthDate: editForm.birthDate || null,
        registrationNumber: editForm.registrationNumber || null,
        cpf: cpfDigits ? cpfDigits : undefined,
        hideCpfLgpd: editForm.hideCpfLgpd,
        avatarUrl: editForm.avatarUrl || null,
        phone: editForm.phone || null,
        institutionalEmail: editForm.institutionalEmail || null,
        officeRoom: editForm.officeRoom || null,
        bio: editForm.bio || null,
        socialLinks: {
          ...(editForm.instagram.trim() ? { instagram: editForm.instagram.trim() } : {}),
          ...(editForm.website.trim() ? { website: editForm.website.trim() } : {}),
        },
        mandateStatus: editForm.mandateStatus,
        replacedCouncilorId: editForm.replacedCouncilorId || null,
        statusReason: editForm.statusReason || null,
        endedOn: editForm.endedOn || null,
        isVotingActive: editForm.isVotingActive,
        loginEmail: editForm.loginEmail.trim() || null,
        cabinetOrganizationId: editForm.cabinetOrganizationId || null,
        newPassword: editForm.newPassword || null,
      });
      if (!res.success) {
        setModalError(res.error || "Não foi possível atualizar o vereador.");
        return;
      }
      setEditingCouncilor(null);
      setSuccess("Dados do parlamentar e sincronização com gabinete atualizados com sucesso.");
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMesa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !context?.legislature?.id || !mesaForm.councilorId) return;
    setSaving(true);
    setModalError(null);
    try {
      const res = await upsertChamberMesaTermAction(organization.id, {
        legislatureId: context.legislature.id,
        councilorId: mesaForm.councilorId,
        biennium: mesaForm.biennium,
        mesaRole: mesaForm.mesaRole,
        startsOn: mesaForm.startsOn,
        endsOn: mesaForm.endsOn,
        status: mesaForm.status,
        notes: mesaForm.notes,
      });
      if (!res.success) {
        setModalError(res.error || "Erro ao registrar cargo da Mesa Diretora.");
        return;
      }
      setIsMesaModalOpen(false);
      setSuccess("Composição da Mesa Diretora salva com sucesso.");
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAdvisor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setSaving(true);
    setModalError(null);
    try {
      const res = await assignCouncilorAdvisorAction(organization.id, {
        targetOrganizationId: advisorForm.targetOrganizationId || context?.chamber?.id || organization.id,
        fullName: advisorForm.fullName,
        email: advisorForm.email,
        roleTitle: advisorForm.roleTitle,
        phone: advisorForm.phone,
        password: advisorForm.password,
      });
      if (!res.success) {
        setModalError(res.error || "Erro ao vincular assessor.");
        return;
      }
      setIsAdvisorModalOpen(false);
      setAdvisorForm({
        targetOrganizationId: context?.chamber?.id || "",
        fullName: "",
        email: "",
        roleTitle: "Assessor(a) Parlamentar",
        phone: "",
        password: "",
      });
      setSuccess("Assessor de bancada/gabinete vinculado com sucesso.");
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveAdvisor = async (membershipId: string, name: string) => {
    if (!organization?.id) return;
    if (!confirm(`Remover acesso de assessor(a) para "${name}"?`)) return;
    const res = await removeCouncilorAdvisorAction(organization.id, membershipId);
    if (!res.success) {
      setError(res.error || "Erro ao remover assessor.");
      return;
    }
    setSuccess(`Acesso de "${name}" removido.`);
    await loadData();
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Gestão Legislativa", href: "/legislativo" },
        { label: "Vereadores & Mesa Diretora", current: true },
      ]}
      topbarActions={
        canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalError(null);
                setLegForm({
                  id: "",
                  name: "",
                  startsOn: "2029-01-01",
                  endsOn: "2032-12-31",
                  totalSeats: String(totalSeats),
                  isCurrent: false,
                });
                setIsLegislaturesModalOpen(true);
              }}
            >
              <CalendarClock className="h-3.5 w-3.5 mr-1" /> Legislaturas ({legislatures.length})
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalError(null);
                setAdvisorForm({
                  targetOrganizationId: context?.chamber?.id || "",
                  fullName: "",
                  email: "",
                  roleTitle: "Assessor(a) de Bancada",
                  phone: "",
                  password: "",
                });
                setIsAdvisorModalOpen(true);
              }}
            >
              <UserPlus className="h-3.5 w-3.5 mr-1" /> Vincular Assessor
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalError(null);
                const existingMap = new Map(
                  (govConfig?.mesa_roles_config ?? []).map((r) => [r.key, r])
                );
                setGovConfigForm({
                  legislatureName: context?.legislature?.name || "Legislatura 2025–2028",
                  startsOn: context?.legislature?.starts_on || "2025-01-01",
                  endsOn: context?.legislature?.ends_on || "2028-12-31",
                  totalSeats: String(totalSeats),
                  mesaTermYears: String(govConfig?.mesa_term_years ?? 2) as "1" | "2",
                  allowMesaReelection: Boolean(govConfig?.allow_mesa_reelection),
                  lomCitationLabel: govConfig?.lom_citation_label || "Lei Orgânica Municipal",
                  riCitationLabel: govConfig?.ri_citation_label || "Regimento Interno da Câmara",
                  commissionsText: (govConfig?.permanent_commissions ?? []).join("\n"),
                  districtsText: (govConfig?.districts_regions ?? []).join("\n"),
                  roles: ALL_MESA_ROLE_OPTIONS.map((opt, idx) => {
                    const saved = existingMap.get(opt.key);
                    return {
                      key: opt.key,
                      label: saved?.label || opt.defaultLabel,
                      active:
                        saved !== undefined
                          ? Boolean(saved.active)
                          : ["presidente", "vice_presidente_1", "vice_presidente_2", "secretario_1", "secretario_2"].includes(opt.key),
                      sort_order: saved?.sort_order ?? idx + 1,
                      required: opt.required,
                    };
                  }),
                });
                setIsGovConfigModalOpen(true);
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5 mr-1" /> Estrutura &amp; Cargos
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalError(null);
                const bounds = parseTermPeriodBounds(effectiveSelectedPeriod);
                const today = new Date().toISOString().slice(0, 10);
                setMesaForm({
                  councilorId: councilors[0]?.id || "",
                  biennium: effectiveSelectedPeriod,
                  mesaRole: activeMesaRoles[0]?.key || "presidente",
                  startsOn: bounds.startsOn,
                  endsOn: bounds.endsOn,
                  status: bounds.startsOn > today ? "scheduled" : "active",
                  notes: "",
                });
                setIsMesaModalOpen(true);
              }}
            >
              <Crown className="h-3.5 w-3.5 mr-1" /> Configurar Mesa
            </Button>
            <Button variant="primary" size="sm" onClick={handleOpenNewModal}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Cadastrar Vereador
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {error && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red">{error}</div>
        )}
        {success && (
          <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-xs text-green font-semibold flex items-center justify-between gap-2">
            <span>{success}</span>
            <button type="button" onClick={() => setSuccess(null)} className="underline cursor-pointer shrink-0">
              Fechar
            </button>
          </div>
        )}

        {loading ? (
          <SkeletonLoader variant="card" count={3} />
        ) : !context?.has_chamber ? (
          <NoticeBanner variant="warning">
            Esta organização ainda não possui uma Câmara Municipal controladora vinculada. Solicite ao Painel Master a vinculação de{" "}
            <code>parent_chamber_org_id</code>.
          </NoticeBanner>
        ) : (
          <>
            {/* Resumo Câmara + Legislatura + Presidência */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 min-w-0">
              <Card>
                <CardContent className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase text-muted">Câmara Controladora</span>
                    <Building2 className="h-4 w-4 text-green" />
                  </div>
                  <div className="font-heading font-bold text-sm text-ink">{context.chamber?.name}</div>
                  <div className="text-xs text-muted">
                    {context.chamber?.municipality} / {context.chamber?.state} ·{" "}
                    <strong className="text-ink">{context.legislature?.name || "Legislatura 2025–2028"}</strong>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase text-muted">Quórum Regimental ({totalSeats} Cadeiras)</span>
                    <Users className="h-4 w-4 text-blue" />
                  </div>
                  <div className="font-heading font-bold text-xl text-ink">
                    {councilors.length} / {totalSeats}{" "}
                    <span className="text-xs font-normal text-muted">cadastrados ({activeVoters} aptos ao voto)</span>
                  </div>
                  <div className="text-[11px] text-muted">
                    Cadeiras livres: <strong>{freeSeats.length}</strong> · Maioria Abs.: <strong>{Math.floor(totalSeats / 2) + 1}</strong> · 2/3: <strong>{Math.ceil((totalSeats * 2) / 3)}</strong>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-green/30 bg-mint/20">
                <CardContent className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase text-tag-greenText">Comando da Presidência</span>
                    <Crown className="h-4 w-4 text-tag-greenText" />
                  </div>
                  {context.active_president ? (
                    <>
                      <div className="font-heading font-bold text-sm text-ink">
                        {context.active_president.parliamentary_name}
                      </div>
                      <div className="text-[11px] text-green font-semibold">
                        Presidente em Exercício ({context.active_president.biennium})
                      </div>
                    </>
                  ) : context.scheduled_next_president ? (
                    <>
                      <div className="font-heading font-bold text-sm text-ink">
                        {context.scheduled_next_president.parliamentary_name}
                      </div>
                      <div className="text-[11px] text-tag-greenText font-semibold flex items-center gap-1">
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                        Assume Presidência em {context.scheduled_next_president.starts_on} (Biênio{" "}
                        {context.scheduled_next_president.biennium})
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-muted">Presidência ainda não configurada.</div>
                  )}
                </CardContent>
              </Card>
            </div>

            {context.scheduled_next_president && (
              <NoticeBanner variant="institutional">
                <strong>Transição Programada de Comando (LOM Art. 28 / RI Art. 78):</strong> A partir de{" "}
                <strong>{context.scheduled_next_president.starts_on}</strong>, o{" "}
                <strong>Vereador {context.scheduled_next_president.parliamentary_name}</strong> assumirá o comando integral da estrutura institucional da{" "}
                {context.chamber?.name} para o biênio {context.scheduled_next_president.biennium}.
              </NoticeBanner>
            )}

            {/* Lista de Vereadores Vinculados */}
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3">
                <div className="min-w-0">
                  <CardTitle className="text-base">
                    Vereadores Vinculados à Câmara ({legislatures[0]?.name || "2025–2028"})
                  </CardTitle>
                  <p className="text-xs text-muted">
                    Cadastro unificado à Câmara Controladora e sincronizado com o Painel Master e Portal da Transparência.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="green" dot>
                    {linkedCabinets.length} gabinete(s) sincronizado(s)
                  </Badge>
                </div>
              </CardHeader>
              <div className="p-3 md:p-0">
                <ResponsiveTable
                  data={councilors}
                  keyExtractor={(c) => c.id}
                  emptyMessage="Nenhum vereador cadastrado nesta legislatura ainda."
                  columns={[
                    {
                      key: "seat",
                      header: "Cadeira",
                      mobileLabel: "Cadeira",
                      className: "font-mono font-bold text-xs whitespace-nowrap",
                      cell: (c) => (
                        <span>
                          {c.seat_number ? `#${String(c.seat_number).padStart(2, "0")}` : "S/N"}
                        </span>
                      ),
                    },
                    {
                      key: "councilor",
                      header: "Vereador / Matrícula",
                      mobileRole: "title",
                      cell: (c) => {
                        const presTerm = mesaTerms.find(
                          (m) => m.councilor_id === c.id && m.mesa_role === "presidente"
                        );
                        return (
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              name={c.parliamentary_name}
                              src={c.avatar_url || undefined}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-xs text-ink flex items-center gap-1.5 flex-wrap">
                                <span>{c.parliamentary_name}</span>
                                {presTerm && (
                                  <Badge variant="green">Pres. {presTerm.biennium}</Badge>
                                )}
                              </div>
                              <div className="text-[11px] text-muted truncate">{c.full_name}</div>
                              <div className="text-[10px] text-muted flex flex-wrap items-center gap-2 mt-0.5">
                                {c.registration_number && (
                                  <span className="font-mono text-ink/80">Mat. {c.registration_number}</span>
                                )}
                                {c.has_cpf_on_file && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-tag-greenText font-medium">
                                    <ShieldCheck className="h-3 w-3" />
                                    {c.hide_cpf_lgpd !== false ? "CPF Oculto (LGPD)" : c.cpf_masked || "CPF LGPD"}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      },
                    },
                    {
                      key: "party",
                      header: "Partido",
                      mobileLabel: "Partido",
                      className: "text-xs whitespace-nowrap",
                      cell: (c) => c.party || "—",
                    },
                    {
                      key: "cabinet",
                      header: "Vínculo / Gabinete",
                      mobileLabel: "Gabinete",
                      className: "text-xs",
                      cell: (c) => {
                        const linkedCab = linkedCabinets.find(
                          (cab) => cab.id === c.cabinet_organization_id
                        );
                        return linkedCab ? (
                          <div className="space-y-0.5">
                            <div className="text-green font-medium">{linkedCab.name}</div>
                            {linkedCab.portal_enabled && linkedCab.portal_slug && (
                              <Link
                                href={`/portal/${linkedCab.portal_slug}`}
                                target="_blank"
                                className="inline-flex items-center gap-1 text-[10px] text-blue hover:underline"
                              >
                                Portal <ExternalLink className="h-2.5 w-2.5" />
                              </Link>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted">Acesso Direto Câmara</span>
                        );
                      },
                    },
                    {
                      key: "mandate",
                      header: "Status",
                      mobileRole: "badge",
                      cell: (c) => (
                        <div className="flex flex-wrap gap-1 justify-end md:justify-start">
                          <Badge variant={c.mandate_status === "titular" ? "green" : c.mandate_status === "extinto" ? "red" : "amber"}>
                            {MANDATE_STATUS_LABELS[c.mandate_status]}
                          </Badge>
                          <Badge variant={c.is_voting_active ? "blue" : "neutral"}>
                            {c.is_voting_active ? "Voto Ativo" : "Sem Voto"}
                          </Badge>
                        </div>
                      ),
                    },
                    {
                      key: "actions",
                      header: "Ações",
                      headerClassName: "text-right",
                      className: "text-right",
                      mobileRole: "actions",
                      cell: (c) =>
                        canManage ? (
                          <div className="inline-flex items-center gap-1 justify-end">
                            <Button variant="ghost" size="sm" onClick={() => handleOpenEdit(c)}>
                              <Edit2 className="h-3.5 w-3.5 mr-1" /> Editar
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Arquivar vereador para Lixeira preservando votos históricos"
                              onClick={() => {
                                setModalError(null);
                                setDeleteCouncilorTarget(c);
                                setDeleteCouncilorReason("");
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red" />
                            </Button>
                          </div>
                        ) : null,
                    },
                  ]}
                />
              </div>
            </Card>

            {/* Mesa Diretora Dinâmica por Período */}
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
                <div>
                  <CardTitle className="text-base">
                    Composição da Mesa Diretora ({activeMesaRoles.length} cargo{activeMesaRoles.length === 1 ? "" : "s"} ativo{activeMesaRoles.length === 1 ? "" : "s"})
                  </CardTitle>
                  <p className="text-xs text-muted">
                    Mandato de {govConfig?.mesa_term_years ?? 2} ano(s) ·{" "}
                    {govConfig?.allow_mesa_reelection
                      ? "Reeleição ao mesmo cargo permitida."
                      : "Vedada a recondução ao mesmo cargo no mandato subsequente."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {termPeriods.map((bi) => (
                    <button
                      key={bi}
                      type="button"
                      onClick={() => setSelectedBiennium(bi)}
                      className={`min-h-[40px] lg:min-h-0 px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
                        effectiveSelectedPeriod === bi
                          ? "bg-green text-white border-green"
                          : "bg-paper text-ink border-line hover:bg-card"
                      }`}
                    >
                      {govConfig?.mesa_term_years === 1 ? `Exercício ${bi}` : `Biênio ${bi}`}
                    </button>
                  ))}
                </div>
              </CardHeader>
              <CardContent
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  activeMesaRoles.length <= 4 ? "lg:grid-cols-4" : "lg:grid-cols-5"
                } gap-3`}
              >
                {activeMesaRoles.map((roleCfg) => {
                  const term = mesaTermsForBiennium.find((t) => t.mesa_role === roleCfg.key);
                  const holder = term ? councilorMap.get(term.councilor_id) : null;
                  return (
                    <div
                      key={roleCfg.key}
                      className={`rounded-lg border p-3 space-y-1.5 ${
                        roleCfg.key === "presidente" && holder
                          ? "border-green/40 bg-mint/30"
                          : "border-line bg-paper/40"
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase text-muted">
                        {roleCfg.label}
                      </div>
                      {holder && term ? (
                        <>
                          <div className="font-semibold text-xs text-ink">{holder.parliamentary_name}</div>
                          <div className="text-[11px] text-muted">
                            {holder.party || "Sem partido"} · {term.starts_on} a {term.ends_on}
                          </div>
                          <Badge
                            variant={
                              term.status === "active"
                                ? "green"
                                : term.status === "interrupted"
                                  ? "red"
                                  : "amber"
                            }
                          >
                            {term.status === "active"
                              ? "Em Exercício"
                              : term.status === "interrupted"
                                ? "Interrompido"
                                : term.status === "ended"
                                  ? "Encerrado"
                                  : "Posse Agendada"}
                          </Badge>
                          {canManage && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {term.status !== "interrupted" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModalError(null);
                                    setMesaTermActionTarget({ term, mode: "interrupt" });
                                    setMesaTermActionReason("");
                                  }}
                                  className="text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-600 hover:bg-amber-500/10 cursor-pointer"
                                >
                                  <XCircle className="h-3 w-3 inline mr-0.5" /> Interromper
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setModalError(null);
                                  setMesaTermActionTarget({ term, mode: "soft_delete" });
                                  setMesaTermActionReason("");
                                }}
                                className="text-[10px] px-1.5 py-0.5 rounded border border-red/40 text-red hover:bg-red/10 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3 inline mr-0.5" /> Remover
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="text-xs text-muted italic">Cargo vago / não registrado</div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            {/* Assessores de Bancada / Gabinetes vinculados */}
            {canManage && (
              <Card>
                <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3">
                  <div>
                    <CardTitle className="text-base">Assessores de Bancada &amp; Gabinete ({advisors.length})</CardTitle>
                    <p className="text-xs text-muted">
                      Equipe vinculada à Câmara (<code>councilor_advisor</code>) ou diretamente aos gabinetes individuais dos vereadores.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setModalError(null);
                      setIsAdvisorModalOpen(true);
                    }}
                  >
                    <UserPlus className="h-3.5 w-3.5 mr-1" /> Novo Assessor
                  </Button>
                </CardHeader>
                <CardContent>
                  {advisors.length === 0 ? (
                    <div className="text-xs text-muted py-4 text-center border border-dashed border-line rounded-lg">
                      Nenhum assessor de bancada vinculado ainda.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {advisors.map((adv) => (
                        <div
                          key={adv.membership_id}
                          className="rounded-lg border border-line bg-paper/40 p-3 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-semibold text-xs text-ink truncate">{adv.display_name}</div>
                            <div className="text-[11px] text-muted truncate">{adv.email || "Sem e-mail"}</div>
                            <div className="text-[10px] text-green font-medium truncate">
                              {adv.organization_name} · {adv.role_title}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveAdvisor(adv.membership_id, adv.display_name)}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line text-muted hover:text-red hover:bg-red/5"
                            title="Remover acesso de assessor"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>

      {/* Modal Cadastrar Vereador (Assistente 4 Passos) */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Cadastrar Vereador na Câmara Municipal"
        description={`Vinculação automática à ${context?.chamber?.name || "Câmara"} (${context?.legislature?.name || "2025–2028"}) com sincronização ao Painel Master.`}
        size="lg"
      >
        <form onSubmit={handleRegisterCouncilor} className="space-y-4 text-xs">
          {/* Stepper visual */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pb-3 border-b border-line">
            {(
              [
                { n: 1, label: "1. Identificação & LGPD" },
                { n: 2, label: "2. Cadeira & Mandato" },
                { n: 3, label: "3. Contato & Perfil" },
                { n: 4, label: "4. Login & Gabinete" },
              ] as const
            ).map((s) => (
              <button
                key={s.n}
                type="button"
                onClick={() => {
                  setModalError(null);
                  setWizardStep(s.n);
                }}
                className={`min-h-[40px] px-2.5 py-2 rounded-lg border font-semibold text-left transition ${
                  wizardStep === s.n
                    ? "bg-green text-white border-green"
                    : wizardStep > s.n
                      ? "bg-mint/40 border-green/40 text-tag-greenText"
                      : "bg-paper border-line text-muted hover:text-ink"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {modalError && (
            <div className="p-2.5 rounded-lg border border-red/30 bg-red/5 text-red font-medium">
              {modalError}
            </div>
          )}

          {/* Passo 1: Identificação, Foto, Matrícula & CPF LGPD */}
          {wizardStep === 1 && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-3 rounded-xl border border-line bg-paper/50">
                <Avatar
                  name={newForm.parliamentaryName || newForm.fullName || "VR"}
                  src={newForm.avatarUrl || undefined}
                  size="lg"
                  className="h-16 w-16 text-lg"
                />
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="font-semibold text-ink">
                    Foto Oficial (opcional para Telão e Portal)
                  </div>
                  <p className="text-[11px] text-muted">
                    Enquanto a foto não for enviada, o Telão exibe automaticamente as iniciais com acabamento institucional e opção de ocultar fotos na votação.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label className="inline-flex min-h-[40px] items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-card hover:bg-mint/30 font-semibold text-ink cursor-pointer">
                      <Camera className="h-3.5 w-3.5 text-green" />
                      {uploadingPhoto ? "Enviando..." : "Enviar Foto"}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        disabled={uploadingPhoto}
                        onChange={(e) => void handlePhotoUpload(e.target.files?.[0], "new")}
                      />
                    </label>
                    {newForm.avatarUrl && (
                      <button
                        type="button"
                        onClick={() => setNewForm((p) => ({ ...p, avatarUrl: "" }))}
                        className="text-[11px] text-red underline cursor-pointer"
                      >
                        Remover foto
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Nome Civil Completo *"
                  placeholder="Ex.: Rogério Antônio da Silva"
                  value={newForm.fullName}
                  onChange={(e) => setNewForm({ ...newForm, fullName: e.target.value })}
                  required
                />
                <Input
                  label="Nome Parlamentar (Telão / Painel) *"
                  placeholder="Ex.: Ver. Rogério"
                  value={newForm.parliamentaryName}
                  onChange={(e) => setNewForm({ ...newForm, parliamentaryName: e.target.value })}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Partido / Federação"
                  placeholder="Ex.: União Brasil"
                  value={newForm.party}
                  onChange={(e) => setNewForm({ ...newForm, party: e.target.value })}
                />
                <Input
                  label="Data de Nascimento (desempate RI Art. 8º § 2º)"
                  type="date"
                  value={newForm.birthDate}
                  onChange={(e) => setNewForm({ ...newForm, birthDate: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl border border-green/20 bg-mint/15">
                <Input
                  label="Matrícula Funcional na Câmara"
                  placeholder="Ex.: VER-2025-002"
                  value={newForm.registrationNumber}
                  onChange={(e) => setNewForm({ ...newForm, registrationNumber: e.target.value })}
                />
                <Input
                  label="CPF (Cofre Criptografado LGPD)"
                  placeholder="000.000.000-00"
                  value={newForm.cpf}
                  onChange={(e) => setNewForm({ ...newForm, cpf: e.target.value })}
                />
                <label className="sm:col-span-2 flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newForm.hideCpfLgpd}
                    onChange={(e) => setNewForm({ ...newForm, hideCpfLgpd: e.target.checked })}
                    className="h-4 w-4 accent-[#176B52]"
                  />
                  <span>
                    <strong>Modo LGPD:</strong> Ocultar CPF nas listagens (manter apenas a <strong>Matrícula</strong> visível; revelação restrita à Presidência, Secretaria e Master).
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* Passo 2: Vínculo com Câmara, Grade de Cadeiras Livres & Mandato */}
          {wizardStep === 2 && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl border border-green/30 bg-mint/20 space-y-1">
                <div className="text-[11px] font-bold uppercase text-tag-greenText">Câmara &amp; Legislatura de Vínculo</div>
                <div className="font-semibold text-ink">
                  {context?.chamber?.name} · {context?.legislature?.name || "Legislatura 2025–2028"}
                </div>
                <div className="text-[10px] font-mono text-muted">ID Câmara: {context?.chamber?.id}</div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">Selecionar Cadeira Livre no Plenário (1 a {totalSeats})</span>
                  <span className="text-[11px] text-muted">{freeSeats.length} livre(s)</span>
                </div>
                <div className="grid grid-cols-5 sm:grid-cols-8 gap-1.5">
                  {Array.from({ length: totalSeats }, (_, idx) => idx + 1).map((seat) => {
                    const occupant = seatOccupantMap.get(seat);
                    const isSelected = newForm.seatNumber === String(seat);
                    return (
                      <button
                        key={seat}
                        type="button"
                        disabled={Boolean(occupant)}
                        onClick={() => setNewForm({ ...newForm, seatNumber: String(seat) })}
                        title={occupant ? `Ocupada por ${occupant.parliamentary_name}` : `Cadeira #${seat} livre`}
                        className={`min-h-[40px] rounded-lg border text-xs font-mono font-bold transition flex items-center justify-center gap-1 ${
                          occupant
                            ? "bg-paper border-line text-muted/50 cursor-not-allowed"
                            : isSelected
                              ? "bg-green text-white border-green shadow-sm"
                              : "bg-card border-green/40 text-green hover:bg-mint/40 cursor-pointer"
                        }`}
                      >
                        {occupant && <Lock className="h-3 w-3" />}
                        #{String(seat).padStart(2, "0")}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Ou Nº Manual da Cadeira"
                  type="number"
                  min={1}
                  max={100}
                  value={newForm.seatNumber}
                  onChange={(e) => setNewForm({ ...newForm, seatNumber: e.target.value })}
                />
                <Select
                  label="Situação do Mandato"
                  value={newForm.mandateStatus}
                  onChange={(e) =>
                    setNewForm({ ...newForm, mandateStatus: e.target.value as ChamberMandateStatus })
                  }
                  options={[
                    { value: "titular", label: "Titular" },
                    { value: "suplente_exercicio", label: "Suplente em Exercício" },
                    { value: "licenciado", label: "Licenciado" },
                  ]}
                />
                <Input
                  label="Data da Posse"
                  type="date"
                  value={newForm.joinedOn}
                  onChange={(e) => setNewForm({ ...newForm, joinedOn: e.target.value })}
                />
              </div>

              {newForm.mandateStatus === "suplente_exercicio" && (
                <Select
                  label="Substituindo o Titular (Suplência)"
                  value={newForm.replacedCouncilorId}
                  onChange={(e) => setNewForm({ ...newForm, replacedCouncilorId: e.target.value })}
                >
                  <option value="">Selecione o titular substituído (opcional)</option>
                  {councilors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.parliamentary_name} ({MANDATE_STATUS_LABELS[c.mandate_status]})
                    </option>
                  ))}
                </Select>
              )}

              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={newForm.isVotingActive}
                  onChange={(e) => setNewForm({ ...newForm, isVotingActive: e.target.checked })}
                  className="h-4 w-4 accent-[#176B52]"
                />
                <span>Habilitar presença e votação eletrônica no Plenário Digital</span>
              </label>
            </div>
          )}

          {/* Passo 3: Contato, Sala & Perfil Público */}
          {wizardStep === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Telefone Institucional"
                  placeholder="(38) 99999-9999"
                  value={newForm.phone}
                  onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })}
                />
                <Input
                  label="E-mail Institucional (Público)"
                  type="email"
                  placeholder={`gabinete.vereador@${context?.chamber?.slug || "camara"}.mg.leg.br`}
                  value={newForm.institutionalEmail}
                  onChange={(e) => setNewForm({ ...newForm, institutionalEmail: e.target.value })}
                />
                <Input
                  label="Sala / Ramal na Câmara"
                  placeholder="Ex.: Sala 04 · Ramal 204"
                  value={newForm.officeRoom}
                  onChange={(e) => setNewForm({ ...newForm, officeRoom: e.target.value })}
                />
              </div>
              <Textarea
                label="Biografia / Apresentação Parlamentar (Portal Público)"
                rows={3}
                placeholder="Principais bandeiras, atuação comunitária e histórico do mandato..."
                value={newForm.bio}
                onChange={(e) => setNewForm({ ...newForm, bio: e.target.value })}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Instagram"
                  placeholder="https://instagram.com/vereador"
                  value={newForm.instagram}
                  onChange={(e) => setNewForm({ ...newForm, instagram: e.target.value })}
                />
                <Input
                  label="Site / Página Oficial"
                  placeholder="https://..."
                  value={newForm.website}
                  onChange={(e) => setNewForm({ ...newForm, website: e.target.value })}
                />
              </div>
            </div>
          )}

          {/* Passo 4: Login + Provisionamento Sincronizado de Gabinete */}
          {wizardStep === 4 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="E-mail de Login no Terminal & Gabinete"
                  type="email"
                  placeholder={`vereador@${context?.chamber?.slug || "camara"}.mg.leg.br`}
                  value={newForm.email}
                  onChange={(e) => setNewForm({ ...newForm, email: e.target.value })}
                />
                <Input
                  label="Senha Inicial (mín. 8 caracteres)"
                  type="password"
                  placeholder="Se vazio, envia convite por e-mail"
                  value={newForm.password}
                  onChange={(e) => setNewForm({ ...newForm, password: e.target.value })}
                />
              </div>

              <div className="border-t border-line pt-3 space-y-3">
                <div className="font-bold text-ink">Estrutura de Gabinete &amp; Sincronização com Painel Master</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: "create_new", title: "Criar Novo Gabinete Agora", desc: "Cria organização, portal e sincroniza no Master" },
                      { id: "link_existing", title: "Vincular Existente", desc: "Conecta a um gabinete já criado no Master" },
                      { id: "none", title: "Sem Gabinete Próprio", desc: "Atuação direta apenas no módulo da Câmara" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewForm({ ...newForm, cabinetMode: opt.id })}
                      className={`p-3 rounded-xl border text-left transition ${
                        newForm.cabinetMode === opt.id
                          ? "border-green bg-mint/30"
                          : "border-line bg-paper/40 hover:bg-card"
                      }`}
                    >
                      <div className="font-bold text-xs text-ink">{opt.title}</div>
                      <div className="text-[11px] text-muted mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>

                {newForm.cabinetMode === "create_new" && (
                  <div className="p-3 rounded-xl border border-green/25 bg-mint/15 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <Input
                        label="Nome do Gabinete *"
                        placeholder="Gabinete Ver. Rogério"
                        value={newForm.newCabinetName}
                        onChange={(e) => setNewForm({ ...newForm, newCabinetName: e.target.value })}
                      />
                      <Input
                        label="Slug (URL /portal/[slug]) *"
                        placeholder="gabinete-rogerio"
                        value={newForm.newCabinetSlug}
                        onChange={(e) => {
                          setSlugTouched(true);
                          setNewForm({ ...newForm, newCabinetSlug: normalizeCabinetSlug(e.target.value) });
                        }}
                      />
                      <Select
                        label="Plano Sincronizado no Master"
                        value={newForm.newCabinetPlanKey}
                        onChange={(e) =>
                          setNewForm({
                            ...newForm,
                            newCabinetPlanKey: e.target.value as "basic" | "pro" | "premium",
                          })
                        }
                        options={[
                          { value: "basic", label: "Essencial" },
                          { value: "pro", label: "Profissional (Recomendado)" },
                          { value: "premium", label: "Premium 360°" },
                        ]}
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newForm.newCabinetPortalEnabled}
                        onChange={(e) =>
                          setNewForm({ ...newForm, newCabinetPortalEnabled: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#176B52]"
                      />
                      <span>Ativar Portal Público do Mandato automaticamente após cadastrar</span>
                    </label>
                  </div>
                )}

                {newForm.cabinetMode === "link_existing" && (
                  <Select
                    label="Gabinete Individual Vinculado a Esta Câmara"
                    value={newForm.cabinetOrganizationId}
                    onChange={(e) =>
                      setNewForm({ ...newForm, cabinetOrganizationId: e.target.value })
                    }
                  >
                    <option value="">Selecione um gabinete...</option>
                    {linkedCabinets.map((cab) => (
                      <option key={cab.id} value={cab.id}>
                        {cab.name} ({cab.slug})
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </div>
          )}

          {/* Navegação do Assistente */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (wizardStep > 1) {
                  setModalError(null);
                  setWizardStep((s) => (s - 1) as 1 | 2 | 3 | 4);
                } else {
                  setIsNewModalOpen(false);
                }
              }}
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              {wizardStep > 1 ? "Voltar" : "Cancelar"}
            </Button>

            {wizardStep < 4 ? (
              <Button key="wizard-next" type="button" variant="primary" onClick={handleNextStep}>
                Próximo Passo <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            ) : (
              <Button key="wizard-submit" type="submit" variant="primary" disabled={saving}>
                {saving ? "Salvando & Sincronizando..." : "Concluir Cadastro do Vereador"}
              </Button>
            )}
          </div>
        </form>
      </Modal>

      {/* Modal Editar Vereador (Perfil Completo, LGPD & Encerramento de Mandato) */}
      <Modal
        isOpen={Boolean(editingCouncilor)}
        onClose={() => setEditingCouncilor(null)}
        title={`Editar Vereador — ${editingCouncilor?.parliamentary_name ?? ""}`}
        size="lg"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
          <div className="flex items-center gap-2 border-b border-line pb-2">
            <button
              type="button"
              onClick={() => setEditTab("profile")}
              className={`min-h-[40px] px-3 py-1.5 rounded-lg border font-semibold ${
                editTab === "profile"
                  ? "bg-green text-white border-green"
                  : "bg-paper border-line text-muted hover:text-ink"
              }`}
            >
              Identificação, Foto &amp; LGPD
            </button>
            <button
              type="button"
              onClick={() => setEditTab("mandate")}
              className={`min-h-[40px] px-3 py-1.5 rounded-lg border font-semibold ${
                editTab === "mandate"
                  ? "bg-green text-white border-green"
                  : "bg-paper border-line text-muted hover:text-ink"
              }`}
            >
              Cadeira, Mandato &amp; Encerramento
            </button>
          </div>

          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}

          {editTab === "profile" && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-3 rounded-xl border border-line bg-paper/50">
                <Avatar
                  name={editForm.parliamentaryName || editForm.fullName || "VR"}
                  src={editForm.avatarUrl || undefined}
                  size="lg"
                  className="h-16 w-16 text-lg"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-[40px] items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-card hover:bg-mint/30 font-semibold text-ink cursor-pointer">
                    <Camera className="h-3.5 w-3.5 text-green" />
                    {uploadingPhoto ? "Enviando..." : "Alterar Foto Oficial"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={uploadingPhoto}
                      onChange={(e) => void handlePhotoUpload(e.target.files?.[0], "edit")}
                    />
                  </label>
                  {editForm.avatarUrl && (
                    <button
                      type="button"
                      onClick={() => setEditForm((p) => ({ ...p, avatarUrl: "" }))}
                      className="text-[11px] text-red underline cursor-pointer"
                    >
                      Remover foto
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Nome Completo *"
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                  required
                />
                <Input
                  label="Nome Parlamentar *"
                  value={editForm.parliamentaryName}
                  onChange={(e) => setEditForm({ ...editForm, parliamentaryName: e.target.value })}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Partido"
                  value={editForm.party}
                  onChange={(e) => setEditForm({ ...editForm, party: e.target.value })}
                />
                <Input
                  label="Data de Nascimento"
                  type="date"
                  value={editForm.birthDate}
                  onChange={(e) => setEditForm({ ...editForm, birthDate: e.target.value })}
                />
              </div>

              <div className="p-3 rounded-xl border border-green/25 bg-mint/15 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-ink flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-green" /> Documentação &amp; Proteção LGPD
                  </span>
                  {editingCouncilor?.has_cpf_on_file && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={revealingCpf}
                      onClick={handleRevealCpf}
                    >
                      {revealedCpf ? <EyeOff className="h-3.5 w-3.5 mr-1" /> : <Eye className="h-3.5 w-3.5 mr-1" />}
                      {revealingCpf
                        ? "Decifrando..."
                        : revealedCpf
                          ? `CPF: ${revealedCpf}`
                          : "Revelar CPF (Auditoria LGPD)"}
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Matrícula Funcional"
                    value={editForm.registrationNumber}
                    onChange={(e) =>
                      setEditForm({ ...editForm, registrationNumber: e.target.value })
                    }
                  />
                  <Input
                    label="Atualizar CPF (opcional — deixe vazio para manter)"
                    placeholder={
                      editingCouncilor?.has_cpf_on_file
                        ? "CPF armazenado no cofre LGPD"
                        : "000.000.000-00"
                    }
                    value={editForm.cpf}
                    onChange={(e) => setEditForm({ ...editForm, cpf: e.target.value })}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editForm.hideCpfLgpd}
                    onChange={(e) => setEditForm({ ...editForm, hideCpfLgpd: e.target.checked })}
                    className="h-4 w-4 accent-[#176B52]"
                  />
                  <span>Ocultar CPF nas listagens (manter visível apenas a Matrícula)</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Telefone"
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                />
                <Input
                  label="E-mail Institucional"
                  type="email"
                  value={editForm.institutionalEmail}
                  onChange={(e) => setEditForm({ ...editForm, institutionalEmail: e.target.value })}
                />
                <Input
                  label="Sala / Ramal"
                  value={editForm.officeRoom}
                  onChange={(e) => setEditForm({ ...editForm, officeRoom: e.target.value })}
                />
              </div>

              <Textarea
                label="Biografia / Portal Público"
                rows={2}
                value={editForm.bio}
                onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Instagram (@usuario ou link)"
                  placeholder="@vereador"
                  value={editForm.instagram}
                  onChange={(e) => setEditForm({ ...editForm, instagram: e.target.value })}
                />
                <Input
                  label="Website / Portal Oficial"
                  placeholder="https://..."
                  value={editForm.website}
                  onChange={(e) => setEditForm({ ...editForm, website: e.target.value })}
                />
              </div>
            </div>
          )}

          {editTab === "mandate" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Nº da Cadeira"
                  type="number"
                  min={1}
                  max={100}
                  value={editForm.seatNumber}
                  onChange={(e) => setEditForm({ ...editForm, seatNumber: e.target.value })}
                />
                <Select
                  label="Situação do Mandato"
                  value={editForm.mandateStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as ChamberMandateStatus;
                    const disableVote =
                      nextStatus === "licenciado" || nextStatus === "afastado" || nextStatus === "extinto";
                    setEditForm({
                      ...editForm,
                      mandateStatus: nextStatus,
                      isVotingActive: disableVote ? false : editForm.isVotingActive,
                    });
                  }}
                  options={[
                    { value: "titular", label: "Titular" },
                    { value: "suplente_exercicio", label: "Suplente em Exercício" },
                    { value: "licenciado", label: "Licenciado" },
                    { value: "afastado", label: "Afastado" },
                    { value: "extinto", label: "Mandato Extinto / Encerrado" },
                  ]}
                />
              </div>

              {editForm.mandateStatus === "suplente_exercicio" && (
                <Select
                  label="Titular Substituído (Suplência)"
                  value={editForm.replacedCouncilorId}
                  onChange={(e) =>
                    setEditForm({ ...editForm, replacedCouncilorId: e.target.value })
                  }
                >
                  <option value="">Nenhum vínculo selecionado</option>
                  {councilors
                    .filter((c) => c.id !== editingCouncilor?.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.parliamentary_name}
                      </option>
                    ))}
                </Select>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Data de Encerramento / Licença (opcional)"
                  type="date"
                  value={editForm.endedOn}
                  onChange={(e) => setEditForm({ ...editForm, endedOn: e.target.value })}
                />
                <Input
                  label="Motivo / Portaria / Ato Oficial"
                  placeholder="Ex.: Licença médica Portaria 12/2026 ou término de mandato"
                  value={editForm.statusReason}
                  onChange={(e) => setEditForm({ ...editForm, statusReason: e.target.value })}
                />
              </div>

              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={editForm.isVotingActive}
                  onChange={(e) => setEditForm({ ...editForm, isVotingActive: e.target.checked })}
                  className="h-4 w-4 accent-[#176B52]"
                />
                <span>Habilitado para presença e votação eletrônica no Plenário</span>
              </label>

              <div className="border-t border-line pt-3 space-y-3">
                <div className="text-xs font-bold text-ink">
                  Acesso ao Sistema &amp; Vínculo com Gabinete
                </div>
                {editingCouncilor?.user_id ? (
                  <div className="text-[11px] text-muted">
                    E-mail de acesso vinculado:{" "}
                    <strong className="text-ink">{editingCouncilor.login_email || "Vinculado no Auth"}</strong>
                  </div>
                ) : (
                  <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                    Este parlamentar ainda não possui login vinculado ao Auth. Informe o e-mail de acesso (e uma senha inicial ou deixe sem senha para enviar convite).
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="E-mail de Login no Sistema"
                    type="email"
                    placeholder="vereador@camara.mg.gov.br"
                    value={editForm.loginEmail}
                    onChange={(e) => setEditForm({ ...editForm, loginEmail: e.target.value })}
                  />
                  <Select
                    label="Gabinete Vinculado (Organização)"
                    value={editForm.cabinetOrganizationId}
                    onChange={(e) =>
                      setEditForm({ ...editForm, cabinetOrganizationId: e.target.value })
                    }
                  >
                    <option value="">Sem gabinete individual vinculado</option>
                    {linkedCabinets.map((cab) => (
                      <option key={cab.id} value={cab.id}>
                        {cab.name} ({cab.slug})
                      </option>
                    ))}
                  </Select>
                </div>
                <Input
                  label={
                    editingCouncilor?.user_id
                      ? "Definir Nova Senha de Acesso (opcional, mín. 8 caracteres)"
                      : "Senha Inicial de Acesso (mín. 8 caracteres — opcional)"
                  }
                  type="password"
                  placeholder={
                    editingCouncilor?.user_id
                      ? "Deixe em branco para manter a senha atual"
                      : "Defina senha imediata ou deixe vazio para convite por e-mail"
                  }
                  value={editForm.newPassword}
                  onChange={(e) => setEditForm({ ...editForm, newPassword: e.target.value })}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setEditingCouncilor(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Configurar Cargo na Mesa Diretora */}
      <Modal
        isOpen={isMesaModalOpen}
        onClose={() => setIsMesaModalOpen(false)}
        title="Configurar Cargo da Mesa Diretora"
        description={`Mandato de ${govConfig?.mesa_term_years ?? 2} ano(s) — ${govConfig?.allow_mesa_reelection ? "Reeleição permitida" : "Vedada recondução imediata ao mesmo cargo"} (${govConfig?.ri_citation_label || "Regimento Interno"}).`}
      >
        <form onSubmit={handleSaveMesa} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Período / Biênio *"
              value={mesaForm.biennium}
              onChange={(e) => {
                const bi = e.target.value;
                const bounds = parseTermPeriodBounds(bi);
                const today = new Date().toISOString().slice(0, 10);
                setMesaForm({
                  ...mesaForm,
                  biennium: bi,
                  startsOn: bounds.startsOn,
                  endsOn: bounds.endsOn,
                  status: bounds.startsOn > today ? "scheduled" : "active",
                });
              }}
              options={termPeriods.map((p, idx) => ({
                value: p,
                label:
                  govConfig?.mesa_term_years === 1
                    ? `${idx + 1}º Ano (${p})`
                    : `${idx + 1}º Biênio (${p})`,
              }))}
            />
            <Select
              label="Cargo na Mesa *"
              value={mesaForm.mesaRole}
              onChange={(e) => setMesaForm({ ...mesaForm, mesaRole: e.target.value as ChamberMesaRole })}
              options={activeMesaRoles.map((r) => ({
                value: r.key,
                label: r.label,
              }))}
            />
          </div>
          <Select
            label="Vereador Designado *"
            value={mesaForm.councilorId}
            onChange={(e) => setMesaForm({ ...mesaForm, councilorId: e.target.value })}
            required
          >
            <option value="">Selecione o vereador...</option>
            {councilors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.parliamentary_name} ({c.party || "S/P"})
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Início do Mandato *"
              type="date"
              value={mesaForm.startsOn}
              onChange={(e) => setMesaForm({ ...mesaForm, startsOn: e.target.value })}
              required
            />
            <Input
              label="Fim do Mandato *"
              type="date"
              value={mesaForm.endsOn}
              onChange={(e) => setMesaForm({ ...mesaForm, endsOn: e.target.value })}
              required
            />
            <Select
              label="Situação"
              value={mesaForm.status}
              onChange={(e) => setMesaForm({ ...mesaForm, status: e.target.value as ChamberMesaTermStatus })}
              options={[
                { value: "scheduled", label: "Agendado (Posse)" },
                { value: "active", label: "Em Exercício" },
                { value: "ended", label: "Encerrado" },
                { value: "interrupted", label: "Interrompido" },
              ]}
            />
          </div>
          <Input
            label="Observação / Ata de Eleição"
            placeholder="Ex.: Eleito para o Biênio 2027–2028 com posse em 01/01/2027"
            value={mesaForm.notes}
            onChange={(e) => setMesaForm({ ...mesaForm, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsMesaModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Mandato da Mesa"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Vincular Assessor de Bancada */}
      <Modal
        isOpen={isAdvisorModalOpen}
        onClose={() => setIsAdvisorModalOpen(false)}
        title="Vincular Assessor de Bancada / Gabinete"
        description="Adiciona assessoria legislativa vinculada diretamente ao gabinete do vereador ou à Câmara."
      >
        <form onSubmit={handleSaveAdvisor} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <Select
            label="Destino do Vínculo *"
            value={advisorForm.targetOrganizationId}
            onChange={(e) =>
              setAdvisorForm({ ...advisorForm, targetOrganizationId: e.target.value })
            }
          >
            {context?.chamber?.id && (
              <option value={context.chamber.id}>
                Câmara Municipal ({context.chamber.name} — Assessor de Bancada)
              </option>
            )}
            {linkedCabinets.map((cab) => (
              <option key={cab.id} value={cab.id}>
                Gabinete: {cab.name}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nome Completo *"
              value={advisorForm.fullName}
              onChange={(e) => setAdvisorForm({ ...advisorForm, fullName: e.target.value })}
              required
            />
            <Input
              label="E-mail *"
              type="email"
              value={advisorForm.email}
              onChange={(e) => setAdvisorForm({ ...advisorForm, email: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Cargo / Função"
              value={advisorForm.roleTitle}
              onChange={(e) => setAdvisorForm({ ...advisorForm, roleTitle: e.target.value })}
            />
            <Input
              label="Senha Inicial (opcional, mín. 8)"
              type="password"
              placeholder="Se vazio, envia convite"
              value={advisorForm.password}
              onChange={(e) => setAdvisorForm({ ...advisorForm, password: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsAdvisorModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Vinculando..." : "Vincular Assessor"}
            </Button>
          </div>
        </form>
      </Modal>
      {/* Modal Estrutura Editável da Câmara & Mesa Diretora */}
      <Modal
        isOpen={isGovConfigModalOpen}
        onClose={() => setIsGovConfigModalOpen(false)}
        title="Estrutura Editável da Câmara & Mesa Diretora"
        description="Configure cadeiras, cargos existentes na Mesa (ex.: 4 ou 5 cargos), comissões permanentes e regiões do município."
        size="lg"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!organization?.id) return;
            setModalError(null);
            setSaving(true);
            try {
              const res = await updateChamberGovernanceConfigAction(organization.id, {
                legislatureId: context?.legislature?.id,
                legislatureName: govConfigForm.legislatureName,
                legislatureStartsOn: govConfigForm.startsOn,
                legislatureEndsOn: govConfigForm.endsOn,
                totalSeats: Number(govConfigForm.totalSeats) || 15,
                mesaTermYears: govConfigForm.mesaTermYears === "1" ? 1 : 2,
                allowMesaReelection: govConfigForm.allowMesaReelection,
                lomCitationLabel: govConfigForm.lomCitationLabel,
                riCitationLabel: govConfigForm.riCitationLabel,
                permanentCommissions: govConfigForm.commissionsText.split("\n"),
                districtsRegions: govConfigForm.districtsText.split("\n"),
                mesaRolesConfig: govConfigForm.roles,
              });
              if (!res.success) {
                setModalError(res.error || "Não foi possível salvar a estrutura da Câmara.");
                return;
              }
              setIsGovConfigModalOpen(false);
              setSuccess("Estrutura institucional e composição da Mesa Diretora atualizadas.");
              await loadData();
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <Input
              label="Total de Cadeiras *"
              type="number"
              min={5}
              max={100}
              value={govConfigForm.totalSeats}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, totalSeats: e.target.value })}
              required
            />
            <Input
              label="Legislatura"
              value={govConfigForm.legislatureName}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, legislatureName: e.target.value })}
            />
            <Input
              label="Início"
              type="date"
              value={govConfigForm.startsOn}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, startsOn: e.target.value })}
            />
            <Input
              label="Término"
              type="date"
              value={govConfigForm.endsOn}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, endsOn: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <Select
              label="Mandato da Mesa Diretora"
              value={govConfigForm.mesaTermYears}
              onChange={(e) =>
                setGovConfigForm({ ...govConfigForm, mesaTermYears: e.target.value as "1" | "2" })
              }
            >
              <option value="2">Bienal (2 anos)</option>
              <option value="1">Anual (1 ano)</option>
            </Select>
            <Input
              label="Rótulo da Lei Orgânica"
              value={govConfigForm.lomCitationLabel}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, lomCitationLabel: e.target.value })}
            />
            <Input
              label="Rótulo do Regimento Interno"
              value={govConfigForm.riCitationLabel}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, riCitationLabel: e.target.value })}
            />
          </div>

          <label className="flex items-center gap-2 cursor-pointer text-ink">
            <input
              type="checkbox"
              checked={govConfigForm.allowMesaReelection}
              onChange={(e) =>
                setGovConfigForm({ ...govConfigForm, allowMesaReelection: e.target.checked })
              }
              className="h-4 w-4 accent-[#176B52]"
            />
            <span>Permitir recondução/reeleição imediata para o mesmo cargo da Mesa Diretora</span>
          </label>

          <div className="rounded-lg border border-line bg-paper/40 p-3 space-y-2">
            <div className="font-semibold text-ink">
              Cargos Ativos &amp; Rótulos da Mesa Diretora (desmarque os inexistentes na Casa, ex.: 2º Vice-Presidente)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {govConfigForm.roles.map((r, idx) => (
                <div key={r.key} className="flex items-center gap-2 rounded border border-line bg-card p-2">
                  <input
                    type="checkbox"
                    checked={r.active}
                    disabled={r.key === "presidente"}
                    onChange={(e) => {
                      const next = [...govConfigForm.roles];
                      next[idx] = { ...r, active: e.target.checked };
                      setGovConfigForm({ ...govConfigForm, roles: next });
                    }}
                    className="h-4 w-4 accent-[#176B52] shrink-0"
                  />
                  <input
                    type="text"
                    value={r.label}
                    onChange={(e) => {
                      const next = [...govConfigForm.roles];
                      next[idx] = { ...r, label: e.target.value };
                      setGovConfigForm({ ...govConfigForm, roles: next });
                    }}
                    className="w-full rounded border border-line bg-paper px-2 py-1 text-xs text-ink"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Textarea
              label="Comissões Permanentes (1 por linha)"
              rows={4}
              value={govConfigForm.commissionsText}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, commissionsText: e.target.value })}
            />
            <Textarea
              label="Distritos / Bairros / Comunidades do Município (1 por linha)"
              rows={4}
              value={govConfigForm.districtsText}
              onChange={(e) => setGovConfigForm({ ...govConfigForm, districtsText: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsGovConfigModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Salvando..." : "Salvar Estrutura da Câmara"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Arquivar / Remover Vereador para Lixeira */}
      <Modal
        isOpen={Boolean(deleteCouncilorTarget)}
        onClose={() => setDeleteCouncilorTarget(null)}
        title={`Arquivar Vereador — ${deleteCouncilorTarget?.parliamentary_name ?? ""}`}
        description="O cadastro será movido para a Lixeira preservando votos históricos e atas, além de liberar a cadeira."
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!organization?.id || !deleteCouncilorTarget) return;
            setSaving(true);
            setModalError(null);
            try {
              const res = await softDeleteChamberCouncilorAction(
                organization.id,
                deleteCouncilorTarget.id,
                deleteCouncilorReason
              );
              if (!res.success) {
                setModalError(res.error || "Erro ao arquivar vereador.");
                return;
              }
              setDeleteCouncilorTarget(null);
              setSuccess(`Vereador "${deleteCouncilorTarget.parliamentary_name}" movido para Lixeira/Histórico.`);
              await loadData();
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <Input
            label="Motivo do arquivamento (opcional)"
            placeholder="Ex.: Extinção de mandato ou desligamento cadastral"
            value={deleteCouncilorReason}
            onChange={(e) => setDeleteCouncilorReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setDeleteCouncilorTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={saving}>
              Confirmar Arquivamento
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Interromper / Excluir Mandato da Mesa */}
      <Modal
        isOpen={Boolean(mesaTermActionTarget)}
        onClose={() => setMesaTermActionTarget(null)}
        title={
          mesaTermActionTarget?.mode === "interrupt"
            ? "Interromper Mandato da Mesa Diretora"
            : "Remover Mandato da Mesa Diretora"
        }
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!organization?.id || !mesaTermActionTarget) return;
            setSaving(true);
            setModalError(null);
            try {
              const res = await deleteOrArchiveMesaTermAction(
                organization.id,
                mesaTermActionTarget.term.id,
                mesaTermActionTarget.mode,
                mesaTermActionReason
              );
              if (!res.success) {
                setModalError(res.error || "Erro ao atualizar mandato da Mesa.");
                return;
              }
              setMesaTermActionTarget(null);
              setSuccess("Mandato da Mesa Diretora atualizado com auditoria.");
              await loadData();
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <Input
            label="Justificativa / Ato da Mesa"
            placeholder="Ex.: Renúncia formal ou destituição nos termos do Regimento Interno"
            value={mesaTermActionReason}
            onChange={(e) => setMesaTermActionReason(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setMesaTermActionTarget(null)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={saving}>
              {mesaTermActionTarget?.mode === "interrupt" ? "Confirmar Interrupção" : "Mover para Lixeira"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Gerenciar Legislaturas da Câmara */}
      <Modal
        isOpen={isLegislaturesModalOpen}
        onClose={() => setIsLegislaturesModalOpen(false)}
        title="Gerenciar Legislaturas da Câmara"
        description="Adicione novas legislaturas, edite datas/cadeiras ou remova legislaturas sem vereadores vinculados."
        size="lg"
      >
        <div className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {legislatures.map((lg) => (
              <div key={lg.id} className="rounded-lg border border-line bg-surface-muted/30 p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-ink flex items-center gap-1.5">
                    {lg.name}
                    {lg.status === "active" && <Badge variant="green">Vigente</Badge>}
                  </div>
                  <div className="text-[11px] text-muted">
                    {lg.starts_on} a {lg.ends_on} · {lg.total_seats} cadeiras
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setLegForm({
                        id: lg.id,
                        name: lg.name,
                        startsOn: lg.starts_on,
                        endsOn: lg.ends_on,
                        totalSeats: String(lg.total_seats),
                        isCurrent: lg.status === "active",
                      })
                    }
                  >
                    <Edit2 className="h-3.5 w-3.5 mr-1" /> Editar
                  </Button>
                  {lg.status !== "active" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={async () => {
                        if (!organization?.id) return;
                        setSaving(true);
                        setModalError(null);
                        try {
                          const r = await deleteChamberLegislatureAction(organization.id, lg.id);
                          if (!r.success) setModalError(r.error || "Erro ao remover legislatura.");
                          else await loadData();
                        } finally {
                          setSaving(false);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!organization?.id) return;
              setSaving(true);
              setModalError(null);
              try {
                const payload = {
                  name: legForm.name,
                  startsOn: legForm.startsOn,
                  endsOn: legForm.endsOn,
                  totalSeats: Number(legForm.totalSeats) || 15,
                  isCurrent: legForm.isCurrent,
                };
                const res = legForm.id
                  ? await updateChamberLegislatureAction(organization.id, legForm.id, payload)
                  : await createChamberLegislatureAction(organization.id, payload);
                if (!res.success) {
                  setModalError(res.error || "Erro ao salvar legislatura.");
                  return;
                }
                setLegForm({
                  id: "",
                  name: "",
                  startsOn: "2029-01-01",
                  endsOn: "2032-12-31",
                  totalSeats: String(totalSeats),
                  isCurrent: false,
                });
                setSuccess("Legislatura salva com sucesso!");
                await loadData();
              } finally {
                setSaving(false);
              }
            }}
            className="rounded-lg border border-line bg-paper p-3 space-y-3"
          >
            <div className="font-bold text-ink">
              {legForm.id ? "Editar Legislatura Selecionada" : "Nova Legislatura"}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="sm:col-span-2">
                <Input
                  label="Nome Oficial *"
                  placeholder="Ex.: Legislatura 2029–2032"
                  value={legForm.name}
                  onChange={(e) => setLegForm({ ...legForm, name: e.target.value })}
                  required
                />
              </div>
              <Input
                label="Início *"
                type="date"
                value={legForm.startsOn}
                onChange={(e) => setLegForm({ ...legForm, startsOn: e.target.value })}
                required
              />
              <Input
                label="Término *"
                type="date"
                value={legForm.endsOn}
                onChange={(e) => setLegForm({ ...legForm, endsOn: e.target.value })}
                required
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-4">
                <div className="w-32">
                  <Input
                    label="Cadeiras *"
                    type="number"
                    min={5}
                    max={100}
                    value={legForm.totalSeats}
                    onChange={(e) => setLegForm({ ...legForm, totalSeats: e.target.value })}
                    required
                  />
                </div>
                <label className="flex items-center gap-2 pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={legForm.isCurrent}
                    onChange={(e) => setLegForm({ ...legForm, isCurrent: e.target.checked })}
                    className="accent-[#176B52]"
                  />
                  <span>Definir como Legislatura Vigente</span>
                </label>
              </div>
              <div className="flex items-center gap-2 pt-4">
                {legForm.id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setLegForm({
                        id: "",
                        name: "",
                        startsOn: "2029-01-01",
                        endsOn: "2032-12-31",
                        totalSeats: String(totalSeats),
                        isCurrent: false,
                      })
                    }
                  >
                    Nova
                  </Button>
                )}
                <Button type="submit" size="sm" variant="primary" disabled={saving}>
                  {legForm.id ? "Atualizar Legislatura" : "Criar Legislatura"}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </Modal>
    </ClientShell>
  );
}
