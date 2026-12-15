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
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listPlatformAdminsAction,
  invitePlatformAdminAction,
  updatePlatformAdminAction,
} from "../../lib/actions/control-plane";

const ROLES_INFO = [
  {
    code: "platform_super_admin",
    name: "Super Administrador",
    desc: "Acesso irrestrito a governança, provisionamento de bancos, gestão de planos e auditoria.",
  },
  {
    code: "platform_security_admin",
    name: "Administrador de Segurança",
    desc: "Gestão de políticas de MFA, aprovação de acessos JIT e análise de trilhas de auditoria.",
  },
  {
    code: "platform_operations",
    name: "Operações & Infraestrutura",
    desc: "Execução de pipelines de provisionamento, monitoramento de microsserviços e retries.",
  },
  {
    code: "platform_support",
    name: "Suporte Nível 3",
    desc: "Abertura de solicitações JIT para apoio emergencial aos inquilinos contratantes.",
  },
  {
    code: "platform_auditor",
    name: "Auditor de Conformidade",
    desc: "Acesso somente-leitura a relatórios de governança, logs imutáveis e conformidade LGPD.",
  },
];

export default function AdminsManagementPage() {
  const [admins, setAdmins] = useState<PlatformAdmin[]>([]);
  const [currentAdminId, setCurrentAdminId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState(false);
  const [selectedAdminHistory, setSelectedAdminHistory] = useState<PlatformAdmin | null>(null);
  const [editingAdmin, setEditingAdmin] = useState<PlatformAdmin | null>(null);
  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState<"active" | "suspended">("active");

  const [newAdminData, setNewAdminData] = useState({
    name: "",
    email: "",
    role: "platform_operations",
  });

  const loadAdmins = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listPlatformAdminsAction();
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setCurrentAdminId(res.currentAdminId);
      setAdmins(res.data as PlatformAdmin[]);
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
    if (confirm(`Tem certeza que deseja revogar o acesso do administrador ${name}?`)) {
      const res = await updatePlatformAdminAction(id, { status: "revoked" });
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      await loadAdmins();
    }
  };

  const handleEditOpen = (admin: PlatformAdmin) => {
    setActionError(null);
    setEditingAdmin(admin);
    setEditName(admin.display_name);
    setEditStatus(admin.status === "suspended" ? "suspended" : "active");
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAdmin) return;
    setSaving(true);
    setActionError(null);
    try {
      const res = await updatePlatformAdminAction(editingAdmin.id, {
        displayName: editName,
        ...(editingAdmin.id !== currentAdminId ? { status: editStatus } : {}),
      });
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      setEditingAdmin(null);
      await loadAdmins();
    } finally {
      setSaving(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    if (!newAdminData.name || !newAdminData.email) return;
    setSaving(true);
    try {
      const res = await invitePlatformAdminAction({
        displayName: newAdminData.name,
        email: newAdminData.email,
        roleKey: newAdminData.role,
      });
      if (!res.success) {
        setActionError(res.error);
        return;
      }
      setIsInviteModalOpen(false);
      setNewAdminData({ name: "", email: "", role: "platform_operations" });
      await loadAdmins();
    } finally {
      setSaving(false);
    }
  };

  const getRoleBadge = (role?: string) => {
    switch (role) {
      case "platform_super_admin":
        return <Badge variant="red">Super Admin</Badge>;
      case "platform_security_admin":
        return <Badge variant="blue">Segurança</Badge>;
      case "platform_operations":
        return <Badge variant="green">Operações</Badge>;
      case "platform_support":
        return <Badge variant="amber">Suporte</Badge>;
      case "platform_auditor":
        return <Badge variant="neutral">Auditor</Badge>;
      default:
        return <Badge variant="neutral">{role || "Admin"}</Badge>;
    }
  };

  return (
    <MasterShell
      title="Gestão de Administradores & MFA"
      subtitle="Diretório de operadores do Control Plane em platform_admins com exigência de MFA AAL2"
      badgeText="MFA TOTP Mandatório"
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsPermissionsModalOpen(true)}
            className="text-xs"
          >
            <Shield className="h-3.5 w-3.5 mr-1 text-green" />
            Matriz de Permissões
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setActionError(null);
              setIsInviteModalOpen(true);
            }}
            className="text-xs"
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Convidar Administrador
          </Button>
        </div>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Política de Segurança Zero-Trust:</strong> Todos os administradores do Control Plane exigem
        obrigatoriamente autenticação em dois fatores (MFA TOTP - AAL2). Sessões sem MFA verificado são barradas pelo Middleware.
      </NoticeBanner>

      {actionError && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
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
            <div className="text-[11px] text-muted">Aguardando registro TOTP</div>
          </div>
          <Mail className="h-8 w-8 text-gold" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Nível de Garantia (AAL)</div>
            <div className="text-2xl font-bold font-heading text-ink">AAL2 Exigido</div>
            <div className="text-[11px] text-muted">RFC 6238 TOTP</div>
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
        <ErrorState
          title="Erro ao carregar operadores"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadAdmins}
        />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Operadores do Control Plane</CardTitle>
              <p className="text-xs text-muted mt-0.5">
                Registros persistidos em `platform_admins` ({admins.length})
              </p>
            </div>
            <Badge variant="green" dot>Sincronizado</Badge>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <Thead>
                <Tr>
                  <Th>Operador / E-mail</Th>
                  <Th>Papel (Role)</Th>
                  <Th>MFA Mandatório</Th>
                  <Th>MFA Status</Th>
                  <Th>Último Acesso</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Ações</Th>
                </Tr>
              </Thead>
              <Tbody>
                {admins.map((admin) => (
                  <Tr key={admin.id} className="hover:bg-paper/40 transition-colors">
                    <Td>
                      <div className="font-semibold text-xs text-ink">{admin.display_name}</div>
                      <div className="text-[11px] text-muted font-mono">{admin.email}</div>
                    </Td>
                    <Td>{getRoleBadge(admin.role)}</Td>
                    <Td>
                      <Badge variant="green" className="text-[9px]">
                        {admin.mfa_required ? "Obrigatório" : "Opcional"}
                      </Badge>
                    </Td>
                    <Td>
                      {admin.mfa_enabled ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-green">
                          <CheckCircle2 className="h-3 w-3" /> AAL2 Ativo
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-gold">
                          <AlertTriangle className="h-3 w-3" /> Pendente
                        </span>
                      )}
                    </Td>
                    <Td className="text-xs text-muted">
                      {admin.last_login_at
                        ? new Date(admin.last_login_at).toLocaleString("pt-BR")
                        : "Sem registro"}
                    </Td>
                    <Td>
                      {admin.status === "active" ? (
                        <Badge variant="green" dot>
                          Ativo
                        </Badge>
                      ) : admin.status === "invited" ? (
                        <Badge variant="amber" dot>
                          Convidado
                        </Badge>
                      ) : (
                        <Badge variant="red" dot>
                          {admin.status}
                        </Badge>
                      )}
                    </Td>
                    <Td className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleEditOpen(admin)}
                          className="text-xs text-muted hover:text-ink h-7 px-2"
                          title="Editar Administrador"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedAdminHistory(admin)}
                          className="text-xs text-green hover:underline h-7 px-2"
                          title="Ver Detalhes"
                        >
                          <History className="h-3.5 w-3.5" />
                        </Button>
                        {admin.id !== currentAdminId && admin.status !== "revoked" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDeleteAdmin(admin.id, admin.display_name)}
                            className="text-xs text-red hover:bg-red/10 h-7 px-2"
                            title="Revogar Administrador"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Modal: Invite Admin */}
      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title="Convidar Novo Administrador Master"
        description="O novo operador receberá um convite por e-mail e deverá configurar o MFA TOTP no primeiro acesso."
        size="md"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4">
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
            label="Papel / Perfil de Acesso *"
            value={newAdminData.role}
            onChange={(e) => setNewAdminData({ ...newAdminData, role: e.target.value })}
          >
            <option value="platform_operations">Operações &amp; Infraestrutura</option>
            <option value="platform_security_admin">Administrador de Segurança</option>
            <option value="platform_support">Suporte Nível 3 (JIT)</option>
            <option value="platform_auditor">Auditor de Conformidade</option>
            <option value="platform_super_admin">Super Administrador</option>
          </Select>

          <div className="rounded border border-line bg-paper/50 p-3 text-xs space-y-1">
            <span className="font-bold text-ink block flex items-center gap-1.5">
              <Key className="h-3.5 w-3.5 text-green" /> Exigência de MFA
            </span>
            <p className="text-muted text-[11px]">
              O sistema aplicará <code>mfa_required = true</code> automaticamente. O acesso a rotas administrativas será liberado somente após pareamento TOTP.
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

      {/* Modal: Permissions Matrix */}
      <Modal
        isOpen={isPermissionsModalOpen}
        onClose={() => setIsPermissionsModalOpen(false)}
        title="Matriz de Papéis e Permissões (RBAC)"
        description="Regras de autorização por perfil de operador no Control Plane"
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {ROLES_INFO.map((r) => (
              <div key={r.code} className="border border-line rounded-lg p-3 bg-paper/20 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-ink">{r.name}</span>
                  <code className="text-[10px] text-muted font-mono">{r.code}</code>
                </div>
                <p className="text-[11px] text-muted">{r.desc}</p>
              </div>
            ))}
          </div>

          <div className="rounded border border-line p-3 bg-mint/30 text-xs">
            <strong className="text-green">Princípio do Menor Privilégio:</strong> Operadores com perfil de suporte não possuem acesso direto a bancos operacionais. O acesso pontual para diagnóstico depende de solicitação JIT aprovada por um segundo operador.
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
        description="Parâmetros administrativos em platform_admins"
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
                <span className="text-muted">Papel no Sistema:</span>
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
              <Button variant="primary" size="sm" onClick={() => setSelectedAdminHistory(null)}>
                OK
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal: Edit Admin */}
      <Modal
        isOpen={!!editingAdmin}
        onClose={() => setEditingAdmin(null)}
        title="Editar Perfil e Status do Administrador"
        description="Altere o nome de exibição ou suspenda um operador secundário."
        size="md"
      >
        {editingAdmin && (
          <form onSubmit={handleEditSave} className="space-y-4">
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
            {editingAdmin.id !== currentAdminId && (
              <Select
                label="Status de Acesso"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as "active" | "suspended")}
              >
                <option value="active">Ativo</option>
                <option value="suspended">Suspenso</option>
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
