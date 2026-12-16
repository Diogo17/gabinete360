"use client";

import React, { useState, useEffect, useCallback } from "react";
import type { PlatformAdmin } from "@gabinete360/types";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Input,
  Select,
  ResponsiveTable,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  ShieldCheck,
  Plus,
  Key,
  Lock,
  History,
  AlertTriangle,
  Mail,
  Shield,
  CheckCircle2,
  Trash2,
  Edit2,
  RefreshCw,
  Send,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listPlatformAdminsAction,
  invitePlatformAdminAction,
  updatePlatformAdminAction,
} from "../../lib/actions/control-plane";
import {
  changePlatformAdminRoleAction,
  deletePlatformAdminAction,
  resetAdminMfaFactorsAction,
  resendPlatformAdminInviteAction,
  getAdminRbacMatrixAction,
} from "../../lib/actions/master-admins";

export default function AdminsManagementPage() {
  const [admins, setAdmins] = useState<PlatformAdmin[]>([]);
  const [currentAdminId, setCurrentAdminId] = useState<string>("");
  const [rbacData, setRbacData] = useState<{ roles: any[]; permissions: any[]; rolePermissions: any[] }>({
    roles: [],
    permissions: [],
    rolePermissions: [],
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState(false);
  const [selectedAdminHistory, setSelectedAdminHistory] = useState<PlatformAdmin | null>(null);
  const [editingAdmin, setEditingAdmin] = useState<PlatformAdmin | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("platform_ops");
  const [editStatus, setEditStatus] = useState<"active" | "suspended" | "revoked">("active");

  const [newAdminData, setNewAdminData] = useState({
    name: "",
    email: "",
    role: "platform_ops",
  });

  const loadAdmins = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, matrixRes] = await Promise.all([
        listPlatformAdminsAction(),
        getAdminRbacMatrixAction(),
      ]);
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setCurrentAdminId(res.currentAdminId);
      setAdmins(res.data as PlatformAdmin[]);
      if (matrixRes.success) {
        setRbacData(matrixRes.data);
      }
    } catch {
      setLoadError("Erro ao carregar operadores do Control Plane.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdmins();
  }, [loadAdmins]);

  const handleDeleteAdmin = async (id: string, name: string) => {
    setActionError(null);
    setActionSuccess(null);
    if (!confirm(`Deseja remover/revogar permanentemente o administrador ${name}?`)) return;
    const res = await deletePlatformAdminAction(id);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setActionSuccess(res.message || `Operador "${name}" removido do Control Plane.`);
    await loadAdmins();
  };

  const handleResetMfa = async (admin: PlatformAdmin) => {
    setActionError(null);
    setActionSuccess(null);
    if (!confirm(`Resetar todos os fatores TOTP de ${admin.display_name}? Será necessário parear um novo QR Code.`)) {
      return;
    }
    const res = await resetAdminMfaFactorsAction(admin.id);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setActionSuccess(res.message);
    await loadAdmins();
  };

  const handleResendInvite = async (admin: PlatformAdmin) => {
    setActionError(null);
    setActionSuccess(null);
    const res = await resendPlatformAdminInviteAction(admin.id);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setActionSuccess(res.message);
  };

  const handleEditOpen = (admin: PlatformAdmin) => {
    setModalError(null);
    setEditingAdmin(admin);
    setEditName(admin.display_name);
    const normalized =
      admin.role === "platform_super_admin"
        ? "super_admin"
        : admin.role === "platform_operations"
          ? "platform_ops"
          : admin.role === "platform_auditor"
            ? "platform_viewer"
            : admin.role || "platform_ops";
    setEditRole(normalized);
    setEditStatus(admin.status === "suspended" ? "suspended" : admin.status === "revoked" ? "revoked" : "active");
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAdmin) return;
    setSaving(true);
    setModalError(null);
    try {
      const res = await updatePlatformAdminAction(editingAdmin.id, {
        displayName: editName,
        ...(editingAdmin.id !== currentAdminId ? { status: editStatus } : {}),
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      if (editRole !== editingAdmin.role) {
        const roleRes = await changePlatformAdminRoleAction(editingAdmin.id, editRole);
        if (!roleRes.success) {
          setModalError(roleRes.error);
          return;
        }
      }
      setEditingAdmin(null);
      setActionSuccess(`Administrador "${editName}" atualizado.`);
      await loadAdmins();
    } finally {
      setSaving(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!newAdminData.name || !newAdminData.email) return;
    setSaving(true);
    try {
      const res = await invitePlatformAdminAction({
        displayName: newAdminData.name,
        email: newAdminData.email,
        roleKey: newAdminData.role,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setIsInviteModalOpen(false);
      setNewAdminData({ name: "", email: "", role: "platform_ops" });
      setActionSuccess("Convite administrativo processado com sucesso.");
      await loadAdmins();
    } finally {
      setSaving(false);
    }
  };

  const getRoleBadge = (role?: string) => {
    switch (role) {
      case "super_admin":
      case "platform_super_admin":
        return <Badge variant="red">Super Admin</Badge>;
      case "platform_security_admin":
        return <Badge variant="blue">Segurança</Badge>;
      case "platform_ops":
      case "platform_operations":
        return <Badge variant="green">Operações</Badge>;
      case "platform_support":
        return <Badge variant="amber">Suporte</Badge>;
      case "platform_viewer":
      case "platform_auditor":
        return <Badge variant="neutral">Auditor / Leitura</Badge>;
      default:
        return <Badge variant="neutral">{role || "Admin"}</Badge>;
    }
  };

  return (
    <MasterShell
      title="Gestão de Administradores & MFA"
      subtitle="Diretório de operadores do Control Plane em platform_admins com papéis RBAC e controle MFA AAL2"
      badgeText="MFA TOTP Mandatório"
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsPermissionsModalOpen(true)}
            className="text-xs whitespace-nowrap"
          >
            <Shield className="h-3.5 w-3.5 mr-1 text-green" />
            Matriz de Permissões
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setModalError(null);
              setIsInviteModalOpen(true);
            }}
            className="text-xs whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Convidar Administrador
          </Button>
        </div>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Política Zero-Trust:</strong> Todos os administradores exigem MFA TOTP (AAL2) e permissões granulares registradas em{" "}
        <code>platform_role_permissions</code>.
      </NoticeBanner>

      {actionError && (
        <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3 rounded-lg border border-green/30 bg-mint/40 text-xs text-green font-semibold flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {actionSuccess}
          </span>
          <button type="button" onClick={() => setActionSuccess(null)} className="underline cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {/* Overview Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Administradores Ativos</div>
            <div className="text-2xl font-bold font-heading text-ink">
              {admins.filter((a) => a.status === "active").length}
            </div>
            <div className="text-[11px] text-green font-semibold flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" /> MFA TOTP obrigatório
            </div>
          </div>
          <ShieldCheck className="h-8 w-8 text-green" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Convites Pendentes</div>
            <div className="text-2xl font-bold font-heading text-ink">
              {admins.filter((a) => a.status === "invited").length}
            </div>
            <div className="text-[11px] text-muted">Aguardando pareamento TOTP</div>
          </div>
          <Mail className="h-8 w-8 text-gold" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Fatores MFA Verificados</div>
            <div className="text-2xl font-bold font-heading text-ink">
              {admins.filter((a) => a.mfa_enabled).length} / {admins.length}
            </div>
            <div className="text-[11px] text-muted">Verificação em tempo real Auth Admin</div>
          </div>
          <Lock className="h-8 w-8 text-blue" />
        </Card>
      </div>

      {loading ? (
        <Card>
          <CardContent className="p-4">
            <SkeletonLoader variant="table-row" count={4} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <ErrorState title="Erro ao carregar operadores" message={loadError} retryLabel="Tentar novamente" onRetry={loadAdmins} />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Operadores do Control Plane</CardTitle>
              <p className="text-xs text-muted mt-0.5">Registros persistidos em platform_admins ({admins.length})</p>
            </div>
            <Badge variant="green" dot>Sincronizado</Badge>
          </CardHeader>
          <CardContent className="p-3 md:p-0">
            <ResponsiveTable
              data={admins}
              keyExtractor={(admin) => admin.id}
              emptyMessage="Nenhum operador cadastrado no Control Plane."
              columns={[
                {
                  key: "operator",
                  header: "Operador / E-mail",
                  mobileRole: "title",
                  cell: (admin) => (
                    <div>
                      <div className="font-semibold text-xs text-ink">{admin.display_name}</div>
                      <div className="text-[11px] text-muted font-mono break-all">{admin.email}</div>
                    </div>
                  ),
                },
                {
                  key: "role",
                  header: "Perfil de Acesso",
                  mobileLabel: "Perfil",
                  mobileRole: "subtitle",
                  cell: (admin) => getRoleBadge(admin.role),
                },
                {
                  key: "mfa",
                  header: "Autenticação MFA",
                  mobileLabel: "MFA",
                  cell: (admin) =>
                    admin.mfa_enabled ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-green">
                        <CheckCircle2 className="h-3 w-3" /> AAL2 Verificado
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-gold">
                        <AlertTriangle className="h-3 w-3" /> Pendente QR
                      </span>
                    ),
                },
                {
                  key: "last_login_at",
                  header: "Último Acesso",
                  mobileLabel: "Último Acesso",
                  className: "text-xs text-muted",
                  cell: (admin) =>
                    admin.last_login_at ? new Date(admin.last_login_at).toLocaleString("pt-BR") : "Sem registro",
                },
                {
                  key: "status",
                  header: "Status",
                  mobileRole: "badge",
                  cell: (admin) =>
                    admin.status === "active" ? (
                      <Badge variant="green" dot>Ativo</Badge>
                    ) : admin.status === "invited" ? (
                      <Badge variant="amber" dot>Convidado</Badge>
                    ) : (
                      <Badge variant="red" dot>{admin.status}</Badge>
                    ),
                },
                {
                  key: "actions",
                  header: "Ações",
                  headerClassName: "text-right",
                  className: "text-right",
                  mobileRole: "actions",
                  cell: (admin) => (
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleEditOpen(admin)}
                        className="text-xs text-muted hover:text-ink min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 px-2"
                        title="Editar Perfil, Papel e Status"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleResetMfa(admin)}
                        className="text-xs text-amber-700 hover:bg-amber-50 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 px-2"
                        title="Resetar MFA TOTP"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleResendInvite(admin)}
                        className="text-xs text-blue hover:bg-blue/10 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 px-2"
                        title="Reenviar Convite / Link"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedAdminHistory(admin)}
                        className="text-xs text-green hover:underline min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 px-2"
                        title="Detalhes"
                      >
                        <History className="h-3.5 w-3.5" />
                      </Button>
                      {admin.id !== currentAdminId && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteAdmin(admin.id, admin.display_name)}
                          className="text-xs text-red hover:bg-red/10 min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 px-2"
                          title="Remover / Revogar Administrador"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </CardContent>
        </Card>
      )}

      {/* Modal: Invite Admin */}
      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title="Convidar Novo Administrador Master"
        description="O novo operador receberá convite por e-mail e configurará o MFA TOTP no primeiro acesso."
        size="md"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <Input
            label="Nome Completo *"
            placeholder="Ex: Dra. Patrícia Mendes"
            value={newAdminData.name}
            onChange={(e) => setNewAdminData({ ...newAdminData, name: e.target.value })}
            required
          />
          <Input
            label="E-mail Corporativo *"
            type="email"
            placeholder="nome@dmiastudio.com"
            value={newAdminData.email}
            onChange={(e) => setNewAdminData({ ...newAdminData, email: e.target.value })}
            required
          />
          <Select
            label="Papel / Perfil RBAC *"
            value={newAdminData.role}
            onChange={(e) => setNewAdminData({ ...newAdminData, role: e.target.value })}
          >
            <option value="platform_ops">Operações da Plataforma</option>
            <option value="platform_security_admin">Administrador de Segurança</option>
            <option value="platform_support">Suporte Nível 2 (JIT)</option>
            <option value="platform_viewer">Auditor / Observabilidade</option>
            <option value="super_admin">Super Administrador</option>
          </Select>

          <div className="rounded border border-line bg-paper/50 p-3 text-xs space-y-1">
            <span className="font-bold text-ink flex items-center gap-1.5">
              <Key className="h-3.5 w-3.5 text-green" /> Exigência de MFA
            </span>
            <p className="text-muted text-[11px]">
              O acesso ao Control Plane exigirá obrigatoriamente verificação MFA AAL2.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="outline" size="sm" type="button" onClick={() => setIsInviteModalOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button variant="primary" size="sm" type="submit" disabled={saving}>
              {saving ? "Enviando..." : "Enviar Convite"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Permissions Matrix (Live from DB) */}
      <Modal
        isOpen={isPermissionsModalOpen}
        onClose={() => setIsPermissionsModalOpen(false)}
        title="Matriz Real de Papéis e Permissões (RBAC Control Plane)"
        description="Dados carregados diretamente de platform_roles, platform_permissions e platform_role_permissions"
        size="lg"
      >
        <div className="space-y-4">
          <div className="overflow-x-auto border border-line rounded-lg">
            <Table>
              <Thead>
                <Tr>
                  <Th>Permissão Granular</Th>
                  {rbacData.roles.map((r) => (
                    <Th key={r.id} className="text-center text-[10px]">{r.role_key}</Th>
                  ))}
                </Tr>
              </Thead>
              <Tbody>
                {rbacData.permissions.map((perm) => (
                  <Tr key={perm.id}>
                    <Td>
                      <div className="font-mono font-bold text-[11px] text-ink">{perm.permission_key}</div>
                      <div className="text-[10px] text-muted">{perm.description}</div>
                    </Td>
                    {rbacData.roles.map((r) => {
                      const has = rbacData.rolePermissions.some(
                        (rp) => rp.role_id === r.id && rp.permission_id === perm.id
                      );
                      return (
                        <Td key={r.id} className="text-center">
                          {has ? <span className="text-green font-bold">✔</span> : <span className="text-muted/40">—</span>}
                        </Td>
                      );
                    })}
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </div>

          <div className="flex justify-end pt-2">
            <Button variant="primary" size="sm" onClick={() => setIsPermissionsModalOpen(false)}>
              Fechar
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal: Admin Details */}
      <Modal
        isOpen={!!selectedAdminHistory}
        onClose={() => setSelectedAdminHistory(null)}
        title={`Cadastro de Operador — ${selectedAdminHistory?.display_name}`}
        size="md"
      >
        {selectedAdminHistory && (
          <div className="space-y-3 text-xs">
            <div className="rounded border border-line p-3 bg-paper/40 space-y-2">
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">E-mail:</span>
                <span className="font-mono font-bold text-ink">{selectedAdminHistory.email}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">Papel RBAC:</span>
                <span className="font-bold text-ink">{selectedAdminHistory.role}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">Último Login:</span>
                <span className="font-medium text-ink">
                  {selectedAdminHistory.last_login_at
                    ? new Date(selectedAdminHistory.last_login_at).toLocaleString("pt-BR")
                    : "Sem registro"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Status:</span>
                <span className="font-semibold text-green">{selectedAdminHistory.status}</span>
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <Button variant="primary" size="sm" onClick={() => setSelectedAdminHistory(null)}>OK</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal: Edit Admin */}
      <Modal
        isOpen={!!editingAdmin}
        onClose={() => setEditingAdmin(null)}
        title="Editar Perfil, Papel RBAC e Status"
        description="Atualize o papel de acesso ou status do administrador."
        size="md"
      >
        {editingAdmin && (
          <form onSubmit={handleEditSave} className="space-y-4">
            {modalError && (
              <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
            )}
            <Input
              label="Nome de Exibição *"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              required
            />
            <Input
              label="E-mail (Inalterável)"
              value={editingAdmin.email}
              disabled
              className="bg-muted-bg cursor-not-allowed opacity-75 font-mono"
            />
            <Select
              label="Papel RBAC *"
              value={editRole}
              onChange={(e) => setEditRole(e.target.value)}
            >
              <option value="super_admin">Super Administrador</option>
              <option value="platform_security_admin">Administrador de Segurança</option>
              <option value="platform_ops">Operações da Plataforma</option>
              <option value="platform_support">Suporte Nível 2 (JIT)</option>
              <option value="platform_viewer">Auditor / Observabilidade</option>
            </Select>
            {editingAdmin.id !== currentAdminId && (
              <Select
                label="Status de Acesso"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as any)}
              >
                <option value="active">Ativo</option>
                <option value="suspended">Suspenso</option>
                <option value="revoked">Revogado</option>
              </Select>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-line">
              <Button variant="outline" size="sm" type="button" onClick={() => setEditingAdmin(null)} disabled={saving}>
                Cancelar
              </Button>
              <Button variant="primary" size="sm" type="submit" disabled={saving}>
                {saving ? "Salvando..." : "Salvar Alterações"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </MasterShell>
  );
}
