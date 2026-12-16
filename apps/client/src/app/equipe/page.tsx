"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import { updateClientUserProfile } from "../../lib/actions/profile";
import {
  inviteTeamMemberAction,
  updateTeamMemberRole,
  removeTeamMember,
  listTeamMembersWithEmailsAction,
  updateTeamMemberProfileAction,
} from "../../lib/actions/cabinet-management";
import {
  Card,
  CardHeader,
  CardTitle,
  Badge,
  Button,
  ResponsiveTable,
  Avatar,
  Modal,
  Input,
  Select,
} from "@gabinete360/ui";
import { UserCheck, Plus, Mail, Edit2, Trash2 } from "lucide-react";
import { type DemoTeamMember } from "../../lib/types/domain";

interface TeamRow extends DemoTeamMember {
  user_id?: string;
}

export default function EquipePage() {
  const {
    organization,
    membership: currentMembership,
    role: currentUserRole,
    isLeadership: isLeader,
    refreshMembership,
  } = useOrganization();
  const [members, setMembers] = useState<TeamRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalMembers, setTotalMembers] = useState(0);
  const PAGE_SIZE = 20;
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editRoleTitle, setEditRoleTitle] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editRole, setEditRole] = useState("advisor");
  const [editStatus, setEditStatus] = useState<"active" | "suspended">("active");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "invited" | "suspended">("all");
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Invite Form State
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [roleTitle, setRoleTitle] = useState("Assessor Parlamentar");
  const [role, setRole] = useState("advisor");
  const [invitePassword, setInvitePassword] = useState("");

  const isChamberOrg = organization?.kind === "chamber";

  const openInviteModal = useCallback(() => {
    setInviteError(null);
    setActionError(null);
    setName("");
    setEmail("");
    setInvitePassword("");
    setRole(isChamberOrg ? "legislative_clerk" : "advisor");
    setRoleTitle(isChamberOrg ? "Secretário(a) Legislativo(a)" : "Assessor Parlamentar");
    setIsInviteModalOpen(true);
  }, [isChamberOrg]);
  const assignableRoleOptions = isChamberOrg
    ? [
        { value: "president", label: "Presidente da Câmara" },
        { value: "mesa_secretary", label: "Secretário(a) da Mesa Diretora" },
        { value: "legislative_clerk", label: "Secretaria Legislativa" },
        { value: "session_operator", label: "Operador(a) de Plenário / Telão" },
        { value: "legal_counsel", label: "Procuradoria Jurídica" },
        { value: "councilor", label: "Vereador(a) (Plenário)" },
        { value: "councilor_advisor", label: "Assessor(a) de Plenário" },
        { value: "admin", label: "Administrador(a) Institucional" },
        { value: "chief_of_staff", label: "Chefia de Gabinete" },
        { value: "staff", label: "Equipe Administrativa" },
      ]
    : [
        { value: "advisor", label: "Assessor (Atendimentos e Agenda)" },
        { value: "staff", label: "Equipe / Atendimento" },
        { value: "intern", label: "Estagiário" },
        { value: "chief_of_staff", label: "Chefe de Gabinete (Acesso Total)" },
        { value: "parliamentarian", label: "Parlamentar Titular" },
      ];

  const loadMembers = useCallback(async () => {
    if (!organization?.id) return;
    const supabase = createClient();
    setActionError(null);
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const [membershipsRes, demandAssignRes, taskAssignRes, emailsRes] = await Promise.all([
      supabase
        .from("memberships")
        .select("*", { count: "exact" })
        .eq("organization_id", organization.id)
        .in("status", ["active", "invited", "suspended"])
        .order("created_at", { ascending: true })
        .range(from, to),
      supabase
        .from("demand_assignments")
        .select("membership_id")
        .eq("organization_id", organization.id)
        .is("ended_at", null),
      supabase
        .from("task_assignments")
        .select("membership_id")
        .eq("organization_id", organization.id),
      isLeader
        ? listTeamMembersWithEmailsAction(organization.id).catch(() => ({ success: false, data: [] }))
        : Promise.resolve({ success: true, data: [] }),
    ]);

    if (membershipsRes.error) {
      setActionError(membershipsRes.error.message || "Falha ao carregar integrantes do gabinete.");
      return;
    }

    setTotalMembers(membershipsRes.count ?? (membershipsRes.data?.length || 0));
    const memberships = membershipsRes.data;
    if (!memberships) return;

    const userIds = memberships.map((m: any) => m.user_id).filter(Boolean);
    const { data: profiles } = userIds.length
      ? await supabase.from("profiles").select("*").in("user_id", userIds)
      : { data: [] };

    const profileMap = new Map((profiles || []).map((p: any) => [p.user_id, p]));
    const emailMap = new Map<string, string>(
      ((emailsRes as any)?.data ?? []).map((e: any) => [e.user_id, e.email || ""])
    );
    const demandsByMember = new Map<string, number>();
    for (const da of demandAssignRes.data ?? []) {
      const mid = (da as { membership_id?: string }).membership_id;
      if (mid) demandsByMember.set(mid, (demandsByMember.get(mid) ?? 0) + 1);
    }
    const tasksByMember = new Map<string, number>();
    for (const ta of taskAssignRes.data ?? []) {
      const mid = (ta as { membership_id?: string }).membership_id;
      if (mid) tasksByMember.set(mid, (tasksByMember.get(mid) ?? 0) + 1);
    }

    const mapped: TeamRow[] = memberships.map((m: any) => {
      const p: any = profileMap.get(m.user_id);
      const displayName = p?.display_name || "Membro do Gabinete";
      return {
        id: m.id,
        user_id: m.user_id,
        organization_id: m.organization_id,
        name: displayName,
        role: m.role,
        role_title: p?.institutional_role || p?.role_title || m.role,
        email: emailMap.get(m.user_id) || "",
        phone: p?.phone || "",
        avatar_initials: displayName.substring(0, 2).toUpperCase(),
        status: m.status,
        active_demands: demandsByMember.get(m.id) ?? 0,
        active_tasks: tasksByMember.get(m.id) ?? 0,
        joined_at: m.joined_at || m.created_at,
      };
    });
    setMembers(mapped);
  }, [organization?.id, isLeader, page]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const handleEditOpen = (m: TeamRow) => {
    setActionError(null);
    setEditingMember(m);
    setEditName(m.name);
    setEditRoleTitle(m.role_title);
    setEditPhone(m.phone || "");
    setEditRole(m.role as string);
    setEditStatus(m.status === "suspended" ? "suspended" : "active");
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !organization?.id) return;
    setSavingEdit(true);
    setActionError(null);

    try {
      if (isLeader && editingMember.user_id) {
        const res = await updateTeamMemberProfileAction(organization.id, editingMember.user_id, {
          display_name: editName,
          institutional_role: editRoleTitle,
          phone: editPhone,
          membershipId: editingMember.id,
          role: editRole,
          status: editingMember.user_id === currentMembership?.user_id ? undefined : editStatus,
        });
        if (!res.success) {
          setActionError(res.error || "Não foi possível atualizar o membro.");
          return;
        }
      } else if (editingMember.user_id && editingMember.user_id === currentMembership?.user_id) {
        const profRes = await updateClientUserProfile({
          displayName: editName,
          roleTitle: editRoleTitle,
          phone: editPhone,
        });
        if (!profRes.success) {
          setActionError(profRes.error || "Não foi possível atualizar seu perfil.");
          return;
        }
        if (isLeader && editRole !== editingMember.role) {
          const roleRes = await updateTeamMemberRole(
            organization.id,
            editingMember.id,
            editRole
          );
          if (!roleRes.success) {
            setActionError(roleRes.error || "Não foi possível atualizar o papel RBAC.");
            return;
          }
        }
      }

      await Promise.all([loadMembers(), refreshMembership()]);
      setEditingMember(null);
      setActionSuccess("Alterações salvas no cadastro da equipe.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteMember = async (id: string, memberName: string) => {
    if (!organization?.id) return;
    setActionError(null);
    if (confirm(`Tem certeza que deseja remover ${memberName} da equipe do gabinete?`)) {
      const res = await removeTeamMember(organization.id, id);
      if (!res.success) {
        setActionError(res.error || "Não foi possível remover o membro da equipe.");
        return;
      }
      setActionSuccess(`${memberName} teve o acesso revogado neste gabinete.`);
      await loadMembers();
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    setActionSuccess(null);
    if (!name.trim() || !email.trim()) {
      setInviteError("Preencha o nome completo e o e-mail corporativo.");
      return;
    }
    if (!organization?.id) {
      setInviteError("Gabinete ativo não identificado.");
      return;
    }

    setInviting(true);
    try {
      const res = await inviteTeamMemberAction(organization.id, {
        name: name.trim(),
        email: email.trim(),
        roleTitle: roleTitle.trim() || (isChamberOrg ? "Servidor da Câmara" : "Assessor Parlamentar"),
        role,
        password: invitePassword.trim() || undefined,
      });

      if (!res.success) {
        setInviteError(res.error || "Não foi possível enviar o convite.");
        return;
      }

      setActionSuccess(
        res.status === "invited"
          ? `Convite enviado para ${email.trim()} e registrado no gabinete.`
          : `${name.trim()} vinculado(a) diretamente à equipe ativa do gabinete.`
      );
      setIsInviteModalOpen(false);
      setName("");
      setEmail("");
      setInvitePassword("");
      setInviteError(null);
      await loadMembers();
    } finally {
      setInviting(false);
    }
  };

  const getRoleBadge = (memberRole: string) => {
    switch (memberRole) {
      case "president":
        return <Badge variant="green">Presidente da Câmara</Badge>;
      case "parliamentarian":
      case "owner":
        return <Badge variant="green">Titular / Parlamentar</Badge>;
      case "chief_of_staff":
      case "admin":
        return <Badge variant="blue">Chefia / Administração</Badge>;
      case "mesa_secretary":
      case "legislative_clerk":
        return <Badge variant="blue">Secretaria Legislativa</Badge>;
      case "session_operator":
        return <Badge variant="blue">Operador de Plenário</Badge>;
      case "legal_counsel":
        return <Badge variant="blue">Procuradoria Jurídica</Badge>;
      case "councilor":
        return <Badge variant="green">Vereador(a)</Badge>;
      case "advisor":
      case "councilor_advisor":
      case "staff":
        return <Badge variant="neutral">Assessor / Equipe</Badge>;
      case "intern":
        return <Badge variant="neutral">Estagiário</Badge>;
      default:
        return <Badge variant="neutral">{memberRole}</Badge>;
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Equipe do Mandato", current: true },
      ]}
      topbarActions={
        isLeader ? (
          <Button variant="primary" size="sm" onClick={openInviteModal}>
            <Plus className="h-4 w-4 mr-1" /> Convidar Membro
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4" />
            <span>
              <strong>Equipe e Controle de Acessos RBAC</strong> — Gerenciamento de servidores,
              assessores parlamentares e atribuição de permissões operacionais.
            </span>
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
          <div className="p-3 rounded-lg border border-green/30 bg-mint/30 text-xs text-green flex items-center justify-between">
            <span>{actionSuccess}</span>
            <button type="button" onClick={() => setActionSuccess(null)} className="underline font-semibold cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        <Card>
          <CardHeader className="py-3 px-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">
              Integrantes no Gabinete ({members.filter((m) => statusFilter === "all" || m.status === statusFilter).length})
            </CardTitle>
            <div className="flex items-center gap-1.5 flex-wrap text-xs">
              {(
                [
                  { id: "all", label: `Todos (${members.length})` },
                  { id: "active", label: `Ativos (${members.filter((m) => m.status === "active").length})` },
                  { id: "invited", label: `Convidados (${members.filter((m) => m.status === "invited").length})` },
                  { id: "suspended", label: `Suspensos (${members.filter((m) => m.status === "suspended").length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                    statusFilter === tab.id
                      ? "bg-green text-white border-green"
                      : "bg-paper border-line text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <div className="p-3 md:p-0">
            <ResponsiveTable
              data={members.filter((m) => statusFilter === "all" || m.status === statusFilter)}
              keyExtractor={(m) => m.id}
              emptyMessage="Nenhum integrante encontrado para o filtro selecionado."
              columns={[
                {
                  key: "member",
                  header: "Membro da Equipe",
                  mobileRole: "title",
                  cell: (m) => (
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar name={m.name} size="sm" />
                      <div className="min-w-0">
                        <div className="font-semibold text-ink text-sm truncate">{m.name}</div>
                        {(m.email || m.phone) && (
                          <div className="text-[11px] text-muted flex items-center gap-1 font-mono truncate">
                            <Mail className="h-3 w-3 text-muted shrink-0" />{" "}
                            <span className="truncate">{m.email || m.phone}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ),
                },
                {
                  key: "role_title",
                  header: "Cargo no Gabinete",
                  mobileLabel: "Cargo",
                  cell: (m) => (
                    <span className="text-xs text-ink font-medium">{m.role_title}</span>
                  ),
                },
                {
                  key: "role",
                  header: "Papel RBAC",
                  mobileLabel: "Papel",
                  cell: (m) => getRoleBadge(m.role),
                },
                {
                  key: "workload",
                  header: "Demandas Atribuídas",
                  mobileLabel: "Carga Atual",
                  cell: (m) => (
                    <span className="text-xs font-semibold text-green">
                      {m.active_demands} demandas · {m.active_tasks} tarefas
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: "Status",
                  mobileRole: "badge",
                  cell: (m) => (
                    <Badge variant={m.status === "active" ? "green" : m.status === "suspended" ? "red" : "amber"}>
                      {m.status === "active" ? "Ativo" : m.status === "suspended" ? "Suspenso" : "Convidado"}
                    </Badge>
                  ),
                },
                {
                  key: "actions",
                  header: "Ações",
                  headerClassName: "text-right",
                  className: "text-right",
                  mobileRole: "actions",
                  cell: (m) => (
                    <div className="flex items-center justify-end gap-1.5">
                      {(isLeader || m.user_id === currentMembership?.user_id) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleEditOpen(m)}
                          className="text-xs text-muted hover:text-ink"
                          title="Editar Perfil e Acesso"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                          <span className="md:hidden ml-1">Editar</span>
                        </Button>
                      )}
                      {isLeader &&
                        m.user_id !== currentMembership?.user_id &&
                        m.role !== "owner" &&
                        m.role !== ("parliamentarian" as any) &&
                        (m.role !== ("president" as any) || currentUserRole === "owner") && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDeleteMember(m.id, m.name)}
                            className="text-xs text-red hover:bg-red/10"
                            title="Remover Acesso"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="md:hidden ml-1">Remover</span>
                          </Button>
                        )}
                    </div>
                  ),
                },
              ]}
            />
            {totalMembers > PAGE_SIZE && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-line text-xs text-muted">
                <span>
                  Página {page} de {Math.max(1, Math.ceil(totalMembers / PAGE_SIZE))} ({totalMembers} registros)
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Anterior
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= Math.ceil(totalMembers / PAGE_SIZE)}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Próxima
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Modal Convidar Membro */}
      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title="Adicionar Membro à Equipe do Gabinete"
      >
        <form onSubmit={handleInvite} className="space-y-4 text-xs">
          <div>
            <label className="font-semibold block mb-1">Nome Completo *</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Lucas Mendonça"
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">E-mail Corporativo *</label>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="assessor@gabinete360.app"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Cargo no Mandato *</label>
              <Input
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                placeholder="Ex.: Assessor Parlamentar"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Nível de Permissão (RBAC) *</label>
              <Select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                options={assignableRoleOptions}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Senha Inicial (opcional — ativação imediata)</label>
            <Input
              type="password"
              value={invitePassword}
              onChange={(e) => setInvitePassword(e.target.value)}
              placeholder="Deixe em branco para enviar convite por e-mail"
            />
            <p className="text-[11px] text-muted mt-1">
              Mínimo 12 caracteres (ou deixe vazio para enviar link de convite por e-mail).
            </p>
          </div>

          {inviteError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
              {inviteError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsInviteModalOpen(false)} disabled={inviting}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={inviting}>
              {inviting ? "Enviando..." : "Enviar Convite"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Perfil de Acesso */}
      <Modal
        isOpen={!!editingMember}
        onClose={() => setEditingMember(null)}
        title="Editar Perfil e Permissões do Membro"
      >
        {editingMember && (
          <form onSubmit={handleEditSave} className="space-y-4 text-xs">
            <div>
              <label className="font-semibold block mb-1">Nome Completo *</label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                disabled={!isLeader && editingMember.user_id !== currentMembership?.user_id}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Cargo no Mandato *</label>
                <Input
                  value={editRoleTitle}
                  onChange={(e) => setEditRoleTitle(e.target.value)}
                  disabled={!isLeader && editingMember.user_id !== currentMembership?.user_id}
                  required
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Telefone de Contato</label>
                <Input
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  disabled={!isLeader && editingMember.user_id !== currentMembership?.user_id}
                  placeholder="(38) 99999-0000"
                />
              </div>
            </div>

            {isLeader && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Papel RBAC *</label>
                  <Select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value)}
                    options={assignableRoleOptions}
                  />
                </div>
                {editingMember.user_id !== currentMembership?.user_id && (
                  <div>
                    <label className="font-semibold block mb-1">Situação de Acesso</label>
                    <Select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as "active" | "suspended")}
                      options={[
                        { value: "active", label: "Ativo" },
                        { value: "suspended", label: "Suspenso" },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <Button variant="ghost" type="button" onClick={() => setEditingMember(null)}>
                Cancelar
              </Button>
              <Button variant="primary" type="submit" disabled={savingEdit}>
                {savingEdit ? "Salvando..." : "Salvar Alterações"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </ClientShell>
  );
}
