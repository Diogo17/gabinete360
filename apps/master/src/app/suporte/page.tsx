"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Select,
  ResponsiveTable,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  Plus,
  ShieldCheck,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Lock,
  ExternalLink,
  Ban,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import {
  listSupportAccessRequestsAction,
  createSupportAccessRequestAction,
  decideSupportAccessRequestAction,
} from "../../lib/actions/control-plane";
import {
  revokeSupportGrantAction,
  consumeSupportGrantAction,
} from "../../lib/actions/master-operations";

interface EnrichedJITRequest {
  id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_slug?: string;
  requested_by: string;
  requester_name: string;
  approved_by?: string | null;
  approver_name?: string | null;
  purpose: string;
  requested_scope: string;
  duration_minutes: number;
  status: string;
  is_expired?: boolean;
  grant_revoked_at?: string | null;
  requested_at: string;
  expires_at: string;
}

interface TenantRef {
  id: string;
  name: string;
  slug: string;
}

export default function SupportJITPage() {
  const [requests, setRequests] = useState<EnrichedJITRequest[]>([]);
  const [tenants, setTenants] = useState<TenantRef[]>([]);
  const [currentAdminId, setCurrentAdminId] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedRequestDetails, setSelectedRequestDetails] = useState<EnrichedJITRequest | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [tenantId, setTenantId] = useState("");
  const [scope, setScope] = useState("read_diagnostics");
  const [duration, setDuration] = useState(60);
  const [purpose, setPurpose] = useState("");

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listSupportAccessRequestsAction();
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setCurrentAdminId(res.currentAdminId);
      setRequests(res.data as EnrichedJITRequest[]);
      const tenantList = res.tenants as TenantRef[];
      setTenants(tenantList);
      if (!tenantId && tenantList[0]?.id) {
        setTenantId(tenantList[0].id);
      }
    } catch {
      setLoadError("Erro ao carregar solicitações de suporte JIT.");
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      const res = await createSupportAccessRequestAction({
        tenantId,
        scope,
        purpose,
        durationMinutes: duration,
      });
      if (!res.success) {
        setModalError(res.error);
        return;
      }
      setIsModalOpen(false);
      setPurpose("");
      setFeedback("Solicitação JIT registrada aguardando aprovação de segundo operador.");
      setTimeout(() => setFeedback(null), 4500);
      await loadRequests();
    } finally {
      setSaving(false);
    }
  };

  const handleDecision = async (id: string, decision: "approve" | "deny") => {
    setActionError(null);
    const res = await decideSupportAccessRequestAction(id, decision);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setFeedback(
      decision === "approve"
        ? "Acesso JIT aprovado com dupla custódia!"
        : "Solicitação de acesso JIT negada."
    );
    setTimeout(() => setFeedback(null), 4500);
    await loadRequests();
  };

  const handleRevoke = async (id: string) => {
    if (!confirm("Revogar imediatamente esta sessão de suporte JIT?")) return;
    setActionError(null);
    const res = await revokeSupportGrantAction(id);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    setFeedback("Concessão JIT revogada com sucesso.");
    await loadRequests();
  };

  const handleEnterSupport = async (req: EnrichedJITRequest) => {
    setActionError(null);
    const res = await consumeSupportGrantAction(req.id);
    if (!res.success) {
      setActionError(res.error);
      return;
    }
    const baseClientUrl = (res.data?.clientAppUrl || "").replace(/\/$/, "");
    if (!baseClientUrl) {
      setActionError("Configure NEXT_PUBLIC_CLIENT_APP_URL para redirecionar à aplicação operacional.");
      return;
    }
    const targetUrl = `${baseClientUrl}/dashboard?jit_grant=${encodeURIComponent(
      res.data.grantId
    )}&org=${encodeURIComponent(res.data.slug || req.tenant_slug || "")}`;
    window.open(targetUrl, "_blank", "noopener,noreferrer");
    setFeedback(
      `Sessão JIT auditada aberta em nova aba para ${req.tenant_name} (escopo ${req.requested_scope}).`
    );
  };

  const getStatusBadge = (req: EnrichedJITRequest) => {
    if (req.status === "revoked" || req.grant_revoked_at) {
      return <Badge variant="red" dot>Revogado</Badge>;
    }
    if (req.status === "expired" || req.is_expired) {
      return <Badge variant="neutral" dot>Expirado</Badge>;
    }
    switch (req.status) {
      case "approved":
        return <Badge variant="green" dot>Ativo (Aprovado)</Badge>;
      case "pending":
        return <Badge variant="amber" dot>Aguardando Aprovação</Badge>;
      case "denied":
        return <Badge variant="red" dot>Negado</Badge>;
      default:
        return <Badge variant="neutral">{req.status === "completed" || req.status === "closed" ? "Encerrado" : req.status}</Badge>;
    }
  };

  const activeApprovedCount = requests.filter(
    (r) => r.status === "approved" && !r.is_expired && !r.grant_revoked_at
  ).length;

  return (
    <MasterShell
      title="Suporte Técnico & Acesso JIT (Just-In-Time)"
      subtitle="Concessão temporária auditada com dupla custódia (approved_by <> requested_by)"
      badgeText="Dupla Custódia JIT (2h Máx)"
      actions={
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            setModalError(null);
            setIsModalOpen(true);
          }}
          className="text-xs whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 mr-1" /> Solicitar Acesso JIT
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Protocolo Zero-Access &amp; Dupla Custódia:</strong> A restrição <code>approved_by &lt;&gt; requested_by</code> impede auto-aprovação e garante trilha auditável de entrada e revogação.
      </NoticeBanner>

      {actionError && (
        <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {feedback && (
        <div className="p-3 bg-mint/40 text-green text-xs font-semibold rounded-md border border-green/20 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Acessos Ativos Agora</div>
            <div className="text-2xl font-bold font-heading text-green">{activeApprovedCount}</div>
            <div className="text-[11px] text-muted">Sessões vigentes dentro da janela</div>
          </div>
          <Clock className="h-8 w-8 text-green" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Solicitações Pendentes</div>
            <div className="text-2xl font-bold font-heading text-gold">
              {requests.filter((r) => r.status === "pending").length}
            </div>
            <div className="text-[11px] text-muted">Aguardando aprovação de segurança</div>
          </div>
          <AlertTriangle className="h-8 w-8 text-gold" />
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Regra de Dupla Custódia</div>
            <div className="text-2xl font-bold font-heading text-ink">2 Operadores</div>
            <div className="text-[11px] text-green font-semibold">Auto-aprovação bloqueada no SQL</div>
          </div>
          <ShieldCheck className="h-8 w-8 text-blue" />
        </Card>
      </div>

      {loading ? (
        <Card>
          <CardContent className="p-4">
            <SkeletonLoader variant="table-row" count={4} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <ErrorState title="Erro ao carregar solicitações JIT" message={loadError} retryLabel="Tentar novamente" onRetry={loadRequests} />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Solicitações de Acesso Emergencial (JIT)</CardTitle>
              <p className="text-xs text-muted mt-0.5">Histórico completo de pedidos e controle de validade</p>
            </div>
            <Badge variant="green" dot>Sincronizado</Badge>
          </CardHeader>
          <CardContent className="p-3 md:p-0">
            <ResponsiveTable
              data={requests}
              keyExtractor={(req) => req.id}
              emptyMessage="Nenhuma solicitação de acesso emergencial JIT registrada."
              columns={[
                {
                  key: "tenant",
                  header: "Inquilino / Justificativa",
                  mobileRole: "title",
                  cell: (req) => (
                    <div>
                      <div className="font-semibold text-xs text-ink">{req.tenant_name}</div>
                      <div className="text-[11px] text-muted line-clamp-2 max-w-sm">{req.purpose}</div>
                    </div>
                  ),
                },
                {
                  key: "requester",
                  header: "Solicitante",
                  mobileLabel: "Solicitante",
                  mobileRole: "subtitle",
                  className: "text-xs text-muted font-medium",
                  cell: (req) => req.requester_name,
                },
                {
                  key: "scope",
                  header: "Escopo",
                  mobileLabel: "Escopo",
                  cell: (req) => (
                    <code className="rounded bg-paper px-2 py-0.5 font-mono text-[11px] text-ink border border-line">
                      {req.requested_scope}
                    </code>
                  ),
                },
                {
                  key: "duration",
                  header: "Duração / Validade",
                  mobileLabel: "Validade",
                  className: "text-xs text-muted",
                  cell: (req) => (
                    <div>
                      <div>{req.duration_minutes} min</div>
                      <div className="text-[10px]">até {new Date(req.expires_at).toLocaleString("pt-BR")}</div>
                    </div>
                  ),
                },
                {
                  key: "approver",
                  header: "Aprovador",
                  mobileLabel: "Aprovador",
                  className: "text-xs text-muted",
                  cell: (req) =>
                    req.approver_name || req.approved_by || <span className="italic text-gold">Pendente</span>,
                },
                {
                  key: "status",
                  header: "Status",
                  mobileRole: "badge",
                  cell: (req) => getStatusBadge(req),
                },
                {
                  key: "actions",
                  header: "Ações",
                  headerClassName: "text-right",
                  className: "text-right",
                  mobileRole: "actions",
                  cell: (req) => {
                    const isSelfRequest = req.requested_by === currentAdminId;
                    const canUseGrant =
                      req.status === "approved" && !req.is_expired && !req.grant_revoked_at;
                    return (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedRequestDetails(req)}
                          className="text-xs text-green hover:underline min-h-[44px] lg:min-h-[28px] lg:h-7 px-2"
                        >
                          Detalhes
                        </Button>

                        {req.status === "pending" && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={isSelfRequest}
                              onClick={() => handleDecision(req.id, "approve")}
                              className="text-xs min-h-[44px] lg:min-h-[28px] lg:h-7 px-2 bg-green whitespace-nowrap"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                              {isSelfRequest ? "Aguarda 2º Admin" : "Aprovar"}
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleDecision(req.id, "deny")}
                              className="text-xs min-h-[44px] lg:min-h-[28px] lg:h-7 px-2 text-red hover:bg-red/10"
                            >
                              <XCircle className="h-3.5 w-3.5 mr-1" /> Negar
                            </Button>
                          </>
                        )}

                        {canUseGrant && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleEnterSupport(req)}
                              className="text-xs min-h-[44px] lg:min-h-[28px] lg:h-7 px-2 whitespace-nowrap"
                            >
                              <ExternalLink className="h-3 w-3 mr-1 text-green" /> Acessar Gabinete
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRevoke(req.id)}
                              className="text-xs min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-7 px-2 text-red hover:bg-red/10"
                              title="Revogar Concessão"
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />
          </CardContent>
        </Card>
      )}

      {/* Modal: New JIT Request */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Solicitar Acesso Temporário JIT"
        description="A concessão expira automaticamente e exige aprovação de um segundo administrador."
        size="md"
      >
        <form onSubmit={handleCreateRequest} className="space-y-4">
          {modalError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-xs text-red">{modalError}</div>
          )}
          <Select label="Inquilino Alvo *" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
            {tenants.length === 0 ? (
              <option value="">Nenhum tenant cadastrado</option>
            ) : (
              tenants.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.slug})</option>
              ))
            )}
          </Select>

          <Select label="Escopo Necessário *" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="read_diagnostics">read_diagnostics — Leitura técnica de logs</option>
            <option value="billing_repair">billing_repair — Ajuste cadastral e faturamento</option>
            <option value="emergency_sync">emergency_sync — Ressincronização de webhooks</option>
            <option value="temporary_investigation">temporary_investigation — Investigação de bug</option>
          </Select>

          <Select label="Duração Máxima *" value={duration.toString()} onChange={(e) => setDuration(Number(e.target.value))}>
            <option value="30">30 minutos</option>
            <option value="60">60 minutos (1 hora)</option>
            <option value="120">120 minutos (2 horas - Limite Máximo)</option>
          </Select>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-ink">Justificativa Técnica (Mín. 10 caracteres) *</label>
            <textarea
              rows={3}
              className="w-full rounded-md border border-line bg-surface p-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-green"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              required
            />
            <span className="text-[10px] text-muted block">Caracteres: {purpose.trim().length} / mínimo 10</span>
          </div>

          <div className="rounded border border-line bg-paper/50 p-3 text-xs space-y-1">
            <strong className="text-ink flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-green" /> Regra dos 2 Operadores:
            </strong>
            <p className="text-[11px] text-muted">Outro administrador de segurança deverá aprovar sua solicitação.</p>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="outline" size="sm" type="button" onClick={() => setIsModalOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button variant="primary" size="sm" type="submit" disabled={saving || !tenantId}>
              {saving ? "Enviando..." : "Enviar Solicitação"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: JIT Details */}
      <Modal
        isOpen={!!selectedRequestDetails}
        onClose={() => setSelectedRequestDetails(null)}
        title={`Detalhes do Acesso JIT — ${selectedRequestDetails?.id}`}
        size="md"
      >
        {selectedRequestDetails && (
          <div className="space-y-3 text-xs">
            <div className="rounded border border-line p-3 bg-paper/30 space-y-2">
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">Inquilino:</span>
                <span className="font-bold text-ink">{selectedRequestDetails.tenant_name}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">Solicitado por:</span>
                <span className="font-semibold text-ink">{selectedRequestDetails.requester_name}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">Escopo:</span>
                <span className="font-mono text-green">{selectedRequestDetails.requested_scope}</span>
              </div>
              <div className="flex justify-between border-b border-line pb-1.5">
                <span className="text-muted">Expira em:</span>
                <span className="font-semibold text-ink">{new Date(selectedRequestDetails.expires_at).toLocaleString("pt-BR")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Aprovador:</span>
                <span className="font-bold text-ink">{selectedRequestDetails.approver_name || selectedRequestDetails.approved_by || "Ainda não aprovado"}</span>
              </div>
            </div>
            <div className="rounded border border-line p-3 bg-paper/20">
              <span className="text-muted block text-[11px] mb-1 font-bold">Justificativa:</span>
              <p className="text-ink leading-relaxed">{selectedRequestDetails.purpose}</p>
            </div>
            <div className="flex justify-end pt-2">
              <Button variant="primary" size="sm" onClick={() => setSelectedRequestDetails(null)}>Fechar</Button>
            </div>
          </div>
        )}
      </Modal>
    </MasterShell>
  );
}
