"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Input,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import {
  Settings,
  Save,
  ShieldCheck,
  Sparkles,
  Database,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { updateMasterAdminProfile } from "../../lib/actions/profile";
import { getSystemDiagnosticsAction } from "../../lib/actions/master-operations";
import { useMasterAdmin } from "../../lib/auth/context";

export default function MasterSettingsPage() {
  const { admin, setAdmin } = useMasterAdmin();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [diag, setDiag] = useState<any>(null);

  const [displayName, setDisplayName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getSystemDiagnosticsAction();
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setDiag(res.data);
      setDisplayName(res.data.operator.display_name || admin?.display_name || "");
    } catch {
      setLoadError("Erro ao carregar configurações globais e diagnóstico do Control Plane.");
    } finally {
      setLoading(false);
    }
  }, [admin?.display_name]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const res = await updateMasterAdminProfile({ displayName });
      if (!res.success) {
        setFeedback({ type: "error", text: res.error || "Não foi possível atualizar seu perfil." });
        return;
      }
      if (admin) {
        setAdmin({ ...admin, display_name: displayName.trim() });
      }
      setFeedback({ type: "success", text: "Perfil do operador Master atualizado com sucesso." });
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <MasterShell
      title="Configurações Globais & Perfil Master"
      subtitle="Parâmetros de ambiente, conectividade de IA, chaves de serviço e perfil do operador"
      badgeText="System Diagnostics"
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => loadDiagnostics()}
          disabled={loading}
          className="text-xs whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
          Reavaliar Diagnóstico
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Configuração Segura:</strong> Valores sensíveis (API keys e Service Role) são verificados exclusivamente no servidor e jamais expostos no navegador.
      </NoticeBanner>

      {feedback && (
        <NoticeBanner
          variant={feedback.type === "success" ? "institutional" : "warning"}
          className="text-xs"
        >
          <span className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-green" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red" />
            )}
            {feedback.text}
          </span>
        </NoticeBanner>
      )}

      {loading && !diag ? (
        <SkeletonLoader variant="card" count={2} />
      ) : loadError ? (
        <ErrorState title="Erro ao carregar configurações" message={loadError} onRetry={loadDiagnostics} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Operator Profile */}
          <Card>
            <CardHeader className="border-b border-line pb-3">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Settings className="h-4 w-4 text-green" /> Meu Perfil Administrativo
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-4">
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <Input
                  label="Nome de Exibição *"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                />
                <Input
                  label="E-mail Corporativo"
                  value={diag?.operator?.email || admin?.email || ""}
                  disabled
                  className="bg-muted-bg opacity-75 font-mono"
                />
                <div className="rounded border border-line bg-paper/40 p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Papel RBAC Ativo:</span>
                    <Badge variant="red">{diag?.operator?.primaryRole || "super_admin"}</Badge>
                  </div>
                  <div className="text-[11px] text-muted">
                    Permissões efetivas: {(diag?.operator?.permissions || []).join(", ")}
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" size="sm" disabled={savingProfile}>
                    <Save className="h-3.5 w-3.5 mr-1" />
                    {savingProfile ? "Salvando..." : "Salvar Perfil"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* System Integrations Diagnostics */}
          <Card>
            <CardHeader className="border-b border-line pb-3">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-green" /> Estado Global das Integrações
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between py-2 border-b border-line">
                <span className="flex items-center gap-2 font-medium text-ink">
                  <Database className="h-4 w-4 text-green" /> Supabase &amp; Schema Control Plane
                </span>
                <Badge variant={diag?.environment?.serviceRoleConfigured ? "green" : "red"} dot>
                  {diag?.environment?.serviceRoleConfigured
                    ? `Ativo (${diag?.environment?.controlPlaneSchema})`
                    : "Incompleto"}
                </Badge>
              </div>

              <div className="flex items-center justify-between py-2 border-b border-line">
                <div>
                  <span className="flex items-center gap-2 font-medium text-ink">
                    <Sparkles className="h-4 w-4 text-green" /> Gemini AI Engine
                  </span>
                  <div className="text-[11px] text-muted">{diag?.environment?.geminiStatusLabel}</div>
                </div>
                <Badge variant={diag?.environment?.geminiReachable ? "green" : "amber"} dot>
                  {diag?.environment?.geminiReachable ? "Operacional" : "Atenção"}
                </Badge>
              </div>

              <div className="flex items-center justify-between py-2 border-b border-line">
                <span className="font-medium text-ink">Webhook WhatsApp Secret</span>
                <Badge variant={diag?.environment?.whatsappWebhookConfigured ? "green" : "amber"}>
                  {diag?.environment?.whatsappWebhookConfigured ? "Configurado" : "Não Definido"}
                </Badge>
              </div>

              <div className="flex items-center justify-between py-2 border-b border-line">
                <span className="font-medium text-ink">Rate Limit Distribuído (Upstash)</span>
                <Badge variant={diag?.environment?.upstashRateLimitConfigured ? "green" : "neutral"}>
                  {diag?.environment?.upstashRateLimitConfigured ? "Upstash Redis" : "Memória Local (Dev)"}
                </Badge>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="font-medium text-ink">Modo Demo / Ambiente</span>
                <Badge variant={diag?.environment?.demoMode ? "amber" : "green"}>
                  {diag?.environment?.nodeEnv} · {diag?.environment?.demoMode ? "Demo Ligado" : "Produção Estrita"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </MasterShell>
  );
}
