"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import {
  getChamberGovernanceOverviewAction,
  registerChamberCouncilorAction,
  updateChamberCouncilorAction,
  upsertChamberMesaTermAction,
} from "../../../lib/actions/chamber-governance";
import type {
  ChamberCouncilor,
  ChamberGovernanceContext,
  ChamberLegislature,
  ChamberMandateStatus,
  ChamberMesaRole,
  ChamberMesaTerm,
  ChamberMesaTermStatus,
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
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
} from "@gabinete360/ui";
import {
  Building2,
  CalendarClock,
  Crown,
  Edit2,
  Plus,
  ShieldCheck,
  Users,
} from "lucide-react";

const MESA_ROLE_LABELS: Record<ChamberMesaRole, string> = {
  presidente: "Presidente da Câmara",
  vice_presidente_1: "1º Vice-Presidente",
  vice_presidente_2: "2º Vice-Presidente (RI Art. 76)",
  secretario_1: "1º Secretário",
  secretario_2: "2º Secretário",
};

const MANDATE_STATUS_LABELS: Record<ChamberMandateStatus, string> = {
  titular: "Titular",
  suplente_exercicio: "Suplente em Exercício",
  licenciado: "Licenciado",
  afastado: "Afastado",
  extinto: "Extinto",
};

export default function ChamberVereadoresPage() {
  const { organization } = useOrganization();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [context, setContext] = useState<ChamberGovernanceContext | null>(null);
  const [legislatures, setLegislatures] = useState<ChamberLegislature[]>([]);
  const [councilors, setCouncilors] = useState<ChamberCouncilor[]>([]);
  const [mesaTerms, setMesaTerms] = useState<ChamberMesaTerm[]>([]);
  const [linkedCabinets, setLinkedCabinets] = useState<
    Array<{ id: string; name: string; slug: string; parliamentarian_name: string | null; status: string }>
  >([]);

  const [selectedBiennium, setSelectedBiennium] = useState<"2025-2026" | "2027-2028">("2027-2028");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [editingCouncilor, setEditingCouncilor] = useState<ChamberCouncilor | null>(null);
  const [isMesaModalOpen, setIsMesaModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [newForm, setNewForm] = useState({
    fullName: "",
    parliamentaryName: "",
    party: "",
    seatNumber: "",
    birthDate: "",
    mandateStatus: "titular" as ChamberMandateStatus,
    email: "",
    password: "",
    cabinetOrganizationId: "",
  });

  const [editForm, setEditForm] = useState({
    seatNumber: "",
    party: "",
    birthDate: "",
    mandateStatus: "titular" as ChamberMandateStatus,
    isVotingActive: true,
  });

  const [mesaForm, setMesaForm] = useState({
    councilorId: "",
    biennium: "2027-2028" as "2025-2026" | "2027-2028",
    mesaRole: "presidente" as ChamberMesaRole,
    startsOn: "2027-01-01",
    endsOn: "2028-12-31",
    status: "scheduled" as ChamberMesaTermStatus,
    notes: "",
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
      setMesaTerms(res.mesaTerms ?? []);
      setLinkedCabinets(res.linkedCabinets ?? []);
    } finally {
      setLoading(false);
    }
  }, [organization?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRegisterCouncilor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id) return;
    setSaving(true);
    setModalError(null);
    try {
      const seat = newForm.seatNumber.trim() ? Number(newForm.seatNumber.trim()) : null;
      const res = await registerChamberCouncilorAction(organization.id, {
        legislatureId: context?.legislature?.id,
        fullName: newForm.fullName,
        parliamentaryName: newForm.parliamentaryName,
        party: newForm.party,
        seatNumber: seat && Number.isFinite(seat) ? seat : null,
        birthDate: newForm.birthDate || null,
        mandateStatus: newForm.mandateStatus,
        email: newForm.email,
        password: newForm.password,
        cabinetOrganizationId: newForm.cabinetOrganizationId || null,
      });
      if (!res.success) {
        setModalError(res.error || "Não foi possível cadastrar o vereador.");
        return;
      }
      setIsNewModalOpen(false);
      setNewForm({
        fullName: "",
        parliamentaryName: "",
        party: "",
        seatNumber: "",
        birthDate: "",
        mandateStatus: "titular",
        email: "",
        password: "",
        cabinetOrganizationId: "",
      });
      setSuccess("Vereador cadastrado e vinculado à Câmara Municipal com sucesso.");
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization?.id || !editingCouncilor) return;
    setSaving(true);
    setModalError(null);
    try {
      const seat = editForm.seatNumber.trim() ? Number(editForm.seatNumber.trim()) : null;
      const res = await updateChamberCouncilorAction(organization.id, editingCouncilor.id, {
        seatNumber: seat && Number.isFinite(seat) ? seat : null,
        party: editForm.party,
        birthDate: editForm.birthDate || null,
        mandateStatus: editForm.mandateStatus,
        isVotingActive: editForm.isVotingActive,
      });
      if (!res.success) {
        setModalError(res.error || "Não foi possível atualizar o vereador.");
        return;
      }
      setEditingCouncilor(null);
      setSuccess("Dados do parlamentar atualizados.");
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

  const totalSeats = context?.legislature?.total_seats ?? 15;
  const activeVoters = councilors.filter((c) => c.is_voting_active).length;
  const mesaTermsForBiennium = mesaTerms.filter((t) => t.biennium === selectedBiennium);
  const councilorMap = new Map(councilors.map((c) => [c.id, c]));
  const canManage = Boolean(context?.caller_can_manage_chamber);

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Gestão Legislativa", href: "/legislativo" },
        { label: "Vereadores & Mesa Diretora", current: true },
      ]}
      topbarActions={
        canManage ? (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalError(null);
                setMesaForm({
                  councilorId: councilors[0]?.id || "",
                  biennium: selectedBiennium,
                  mesaRole: "presidente",
                  startsOn: selectedBiennium === "2027-2028" ? "2027-01-01" : "2025-01-01",
                  endsOn: selectedBiennium === "2027-2028" ? "2028-12-31" : "2026-12-31",
                  status: selectedBiennium === "2027-2028" ? "scheduled" : "active",
                  notes: "",
                });
                setIsMesaModalOpen(true);
              }}
            >
              <Crown className="h-3.5 w-3.5 mr-1" /> Configurar Mesa
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setModalError(null);
                setIsNewModalOpen(true);
              }}
            >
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
          <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-xs text-green font-semibold flex items-center justify-between">
            <span>{success}</span>
            <button type="button" onClick={() => setSuccess(null)} className="underline cursor-pointer">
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
                    Abertura (1/3): <strong>5</strong> · Maioria Abs.: <strong>8</strong> · Qualificado (2/3): <strong>10</strong>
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
                {context.chamber?.name} para o biênio {context.scheduled_next_president.biennium} (pautas, despachos, telões, portarias e secretaria), mantendo isolados os dados privados de eleitores dos demais gabinetes.
              </NoticeBanner>
            )}

            {/* Tabela de Vereadores Vinculados */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle className="text-base">Vereadores Vinculados à Câmara ({legislatures[0]?.name || "2025–2028"})</CardTitle>
                  <p className="text-xs text-muted">
                    Todos os parlamentares cadastrados (com ou sem gabinete individual à parte) respondem a esta Câmara e integram o quórum de Plenário.
                  </p>
                </div>
                <Badge variant="green" dot>
                  {linkedCabinets.length} gabinete(s) vinculados
                </Badge>
              </CardHeader>
              <div className="overflow-x-auto">
                <Table>
                  <Thead>
                    <Tr>
                      <Th>Cadeira</Th>
                      <Th>Vereador</Th>
                      <Th>Partido</Th>
                      <Th>Vínculo / Gabinete</Th>
                      <Th>Status do Mandato</Th>
                      <Th>Voto em Plenário</Th>
                      <Th className="text-right">Ações</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {councilors.length === 0 ? (
                      <Tr>
                        <Td colSpan={7} className="text-center py-8 text-xs text-muted">
                          Nenhum vereador cadastrado nesta legislatura ainda.
                        </Td>
                      </Tr>
                    ) : (
                      councilors.map((c) => {
                        const linkedCab = linkedCabinets.find((cab) => cab.id === c.cabinet_organization_id);
                        const presTerm = mesaTerms.find(
                          (m) => m.councilor_id === c.id && m.mesa_role === "presidente"
                        );
                        return (
                          <Tr key={c.id}>
                            <Td className="font-mono font-bold text-xs">
                              {c.seat_number ? `#${String(c.seat_number).padStart(2, "0")}` : "S/N"}
                            </Td>
                            <Td>
                              <div className="font-semibold text-xs text-ink flex items-center gap-1.5">
                                <span>{c.parliamentary_name}</span>
                                {presTerm && (
                                  <Badge variant="green">
                                    Pres. {presTerm.biennium}
                                  </Badge>
                                )}
                              </div>
                              <div className="text-[11px] text-muted">{c.full_name}</div>
                            </Td>
                            <Td className="text-xs">{c.party || "—"}</Td>
                            <Td className="text-xs">
                              {linkedCab ? (
                                <span className="text-green font-medium">{linkedCab.name}</span>
                              ) : (
                                <span className="text-muted">Acesso Direto Câmara</span>
                              )}
                            </Td>
                            <Td>
                              <Badge variant={c.mandate_status === "titular" ? "green" : "amber"}>
                                {MANDATE_STATUS_LABELS[c.mandate_status]}
                              </Badge>
                            </Td>
                            <Td>
                              <Badge variant={c.is_voting_active ? "blue" : "neutral"}>
                                {c.is_voting_active ? "Habilitado" : "Inativo"}
                              </Badge>
                            </Td>
                            <Td className="text-right">
                              {canManage && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => {
                                    setModalError(null);
                                    setEditingCouncilor(c);
                                    setEditForm({
                                      seatNumber: c.seat_number ? String(c.seat_number) : "",
                                      party: c.party || "",
                                      birthDate: c.birth_date || "",
                                      mandateStatus: c.mandate_status,
                                      isVotingActive: c.is_voting_active,
                                    });
                                  }}
                                >
                                  <Edit2 className="h-3.5 w-3.5 mr-1" /> Editar
                                </Button>
                              )}
                            </Td>
                          </Tr>
                        );
                      })
                    )}
                  </Tbody>
                </Table>
              </div>
            </Card>

            {/* Mesa Diretora por Biênio */}
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-green" /> Mesa Diretora por Biênio (LOM Art. 28 / RI Art. 76)
                  </CardTitle>
                  <p className="text-xs text-muted">
                    Mandato de 2 anos, vedada recondução para o mesmo cargo no biênio imediatamente subsequente.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {(["2025-2026", "2027-2028"] as const).map((bi) => (
                    <button
                      key={bi}
                      type="button"
                      onClick={() => setSelectedBiennium(bi)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
                        selectedBiennium === bi
                          ? "bg-green text-white border-green"
                          : "bg-paper text-ink border-line hover:bg-card"
                      }`}
                    >
                      Biênio {bi}
                    </button>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {(Object.keys(MESA_ROLE_LABELS) as ChamberMesaRole[]).map((roleKey) => {
                  const term = mesaTermsForBiennium.find((t) => t.mesa_role === roleKey);
                  const holder = term ? councilorMap.get(term.councilor_id) : null;
                  return (
                    <div
                      key={roleKey}
                      className={`rounded-lg border p-3 space-y-1.5 ${
                        roleKey === "presidente" && holder
                          ? "border-green/40 bg-mint/30"
                          : "border-line bg-paper/40"
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase text-muted">
                        {MESA_ROLE_LABELS[roleKey]}
                      </div>
                      {holder && term ? (
                        <>
                          <div className="font-semibold text-xs text-ink">{holder.parliamentary_name}</div>
                          <div className="text-[11px] text-muted">
                            {holder.party || "Sem partido"} · {term.starts_on} a {term.ends_on}
                          </div>
                          <Badge variant={term.status === "active" ? "green" : "amber"}>
                            {term.status === "active" ? "Em Exercício" : "Posse Agendada"}
                          </Badge>
                        </>
                      ) : (
                        <div className="text-xs text-muted italic">Cargo vago / não registrado</div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* Modal Cadastrar Vereador */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Cadastrar Vereador na Câmara Municipal"
        description="Todo parlamentar cadastrado fica vinculado à Câmara Municipal e à Legislatura ativa (2025–2028)."
      >
        <form onSubmit={handleRegisterCouncilor} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nome Completo *"
              placeholder="Ex.: Rogério / Macarrão"
              value={newForm.fullName}
              onChange={(e) => setNewForm({ ...newForm, fullName: e.target.value })}
              required
            />
            <Input
              label="Nome Parlamentar (Painel / Telão) *"
              placeholder="Ex.: Ver. Rogério"
              value={newForm.parliamentaryName}
              onChange={(e) => setNewForm({ ...newForm, parliamentaryName: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Partido"
              placeholder="Ex.: União Brasil"
              value={newForm.party}
              onChange={(e) => setNewForm({ ...newForm, party: e.target.value })}
            />
            <Input
              label="Nº da Cadeira (1..15)"
              type="number"
              min={1}
              max={totalSeats}
              value={newForm.seatNumber}
              onChange={(e) => setNewForm({ ...newForm, seatNumber: e.target.value })}
            />
            <Input
              label="Data de Nascimento"
              type="date"
              value={newForm.birthDate}
              onChange={(e) => setNewForm({ ...newForm, birthDate: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Situação do Mandato"
              value={newForm.mandateStatus}
              onChange={(e) => setNewForm({ ...newForm, mandateStatus: e.target.value as ChamberMandateStatus })}
              options={[
                { value: "titular", label: "Titular" },
                { value: "suplente_exercicio", label: "Suplente em Exercício" },
                { value: "licenciado", label: "Licenciado" },
              ]}
            />
            <Select
              label="Vincular Gabinete Individual (opcional)"
              value={newForm.cabinetOrganizationId}
              onChange={(e) => setNewForm({ ...newForm, cabinetOrganizationId: e.target.value })}
            >
              <option value="">Sem gabinete individual à parte</option>
              {linkedCabinets.map((cab) => (
                <option key={cab.id} value={cab.id}>
                  {cab.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="border-t border-line pt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="E-mail de Acesso em Plenário (opcional)"
              type="email"
              placeholder="vereador@januaria.mg.leg.br"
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
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button type="button" variant="ghost" onClick={() => setIsNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Salvando..." : "Vincular Vereador"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Vereador */}
      <Modal
        isOpen={Boolean(editingCouncilor)}
        onClose={() => setEditingCouncilor(null)}
        title={`Editar Vereador — ${editingCouncilor?.parliamentary_name ?? ""}`}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Nº da Cadeira"
              type="number"
              min={1}
              max={totalSeats}
              value={editForm.seatNumber}
              onChange={(e) => setEditForm({ ...editForm, seatNumber: e.target.value })}
            />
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
          <Select
            label="Situação do Mandato"
            value={editForm.mandateStatus}
            onChange={(e) => setEditForm({ ...editForm, mandateStatus: e.target.value as ChamberMandateStatus })}
            options={[
              { value: "titular", label: "Titular" },
              { value: "suplente_exercicio", label: "Suplente em Exercício" },
              { value: "licenciado", label: "Licenciado" },
              { value: "afastado", label: "Afastado" },
              { value: "extinto", label: "Extinto" },
            ]}
          />
          <label className="flex items-center gap-2 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={editForm.isVotingActive}
              onChange={(e) => setEditForm({ ...editForm, isVotingActive: e.target.checked })}
              className="accent-[#176B52]"
            />
            <span>Habilitado para presença e votação eletrônica no Plenário</span>
          </label>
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
        description="Validação automática de biênio (2 anos) e proibição de reeleição ao mesmo cargo (LOM Art. 28 / RI Art. 78)."
      >
        <form onSubmit={handleSaveMesa} className="space-y-4 text-xs">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Biênio *"
              value={mesaForm.biennium}
              onChange={(e) => {
                const bi = e.target.value as "2025-2026" | "2027-2028";
                setMesaForm({
                  ...mesaForm,
                  biennium: bi,
                  startsOn: bi === "2027-2028" ? "2027-01-01" : "2025-01-01",
                  endsOn: bi === "2027-2028" ? "2028-12-31" : "2026-12-31",
                });
              }}
              options={[
                { value: "2025-2026", label: "1º Biênio (2025–2026)" },
                { value: "2027-2028", label: "2º Biênio (2027–2028)" },
              ]}
            />
            <Select
              label="Cargo na Mesa *"
              value={mesaForm.mesaRole}
              onChange={(e) => setMesaForm({ ...mesaForm, mesaRole: e.target.value as ChamberMesaRole })}
              options={(Object.keys(MESA_ROLE_LABELS) as ChamberMesaRole[]).map((k) => ({
                value: k,
                label: MESA_ROLE_LABELS[k],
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
    </ClientShell>
  );
}
