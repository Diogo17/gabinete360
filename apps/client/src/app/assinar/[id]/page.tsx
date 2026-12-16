'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Select, Textarea } from '@gabinete360/ui';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  FileText,
  Lock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  Printer,
  Download,
} from 'lucide-react';
import { SIGNATURE_LEGAL_DISCLAIMERS, type SignatureLevel } from '@/lib/signature/types';

const SIGNER_ROLE_LABELS: Record<string, string> = {
  parliamentarian: 'Titular / Parlamentar',
  president: 'Presidente da Câmara',
  chief_of_staff: 'Chefia de Gabinete',
  mesa_secretary: 'Secretário(a) da Mesa Diretora',
  legislative_clerk: 'Secretaria Legislativa',
  legal_counsel: 'Procuradoria Jurídica',
  session_operator: 'Operador(a) de Plenário',
  councilor: 'Vereador(a)',
  councilor_advisor: 'Assessor(a) de Plenário',
  advisor: 'Assessor(a) Parlamentar',
  staff: 'Equipe Técnica',
  intern: 'Estagiário(a)',
  admin: 'Administrador(a)',
  owner: 'Titular da Organização',
};

const PARTICIPANT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  ready: 'Disponível para Assinar',
  signed: 'Assinado',
  declined: 'Recusado',
  expired: 'Expirado',
};

const SIGNING_MODE_LABELS: Record<string, string> = {
  single: 'Assinatura Única',
  sequential: 'Assinatura Sequencial',
  parallel: 'Assinatura Paralela',
};

interface SignatureDetailResponse {
  request: {
    id: string;
    organization_id: string;
    document_id: string;
    document_version_id: string | null;
    document_hash: string;
    signing_mode: 'single' | 'sequential' | 'parallel';
    status: string;
    expires_at: string | null;
    completed_at: string | null;
    created_at: string;
  };
  document: {
    id: string;
    type: string;
    number: string;
    year: number;
    title: string;
    summary: string;
    authorship: string | null;
    versionNumber: number | null;
    frozenContent: string;
  } | null;
  policy: {
    policyName: string;
    requiredLevel: SignatureLevel;
    legalBasisReference: string | null;
    legalDisclaimer: string;
  };
  integrityValid: boolean;
  recomputedHash: string;
  participants: Array<{
    id: string;
    user_id: string | null;
    signer_role: string;
    sequence_order: number;
    status: string;
    signed_at: string | null;
    declined_at: string | null;
    decline_reason: string | null;
  }>;
  canSign: boolean;
  artifact: {
    id: string;
    signed_file_hash: string;
    format: string;
    signature_validation_status: string;
    generated_at: string;
  } | null;
  artifactSignedUrl?: string | null;
  auditEvents: Array<{
    id: string;
    event_type: string;
    timestamp: string;
    previous_event_hash: string | null;
    event_hash: string;
  }>;
}

const LEVEL_LABELS: Record<SignatureLevel, string> = {
  none: 'Sem assinatura',
  simple: 'Eletrônica Simples',
  advanced_native: 'Eletrônica Avançada Nativa',
  qualified_icp_brasil: 'Qualificada ICP-Brasil',
  govbr_advanced: 'Avançada Gov.br',
};

const STATUS_BADGE: Record<string, { label: string; variant: 'green' | 'amber' | 'red' | 'blue' | 'neutral' }> = {
  ready_to_sign: { label: 'Pronta para Assinar', variant: 'blue' },
  signed_partially: { label: 'Assinada Parcialmente', variant: 'amber' },
  signed_completed: { label: 'Assinatura Concluída', variant: 'green' },
  declined: { label: 'Recusada', variant: 'red' },
  expired: { label: 'Expirada', variant: 'neutral' },
  cancelled: { label: 'Cancelada', variant: 'neutral' },
  integrity_invalid: { label: 'Integridade Inválida', variant: 'red' },
};

export default function AssinarDocumentoPage() {
  const params = useParams<{ id: string }>();
  const requestId = params?.id || '';

  const [data, setData] = useState<SignatureDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [confirmed, setConfirmed] = useState(false);
  const [mode, setMode] = useState<'sign' | 'decline'>('sign');
  const [declineReason, setDeclineReason] = useState('');
  const [privacyMode, setPrivacyMode] = useState<'metadata_only' | 'full_authorized' | 'disabled'>('metadata_only');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const loadRequest = useCallback(async () => {
    if (!requestId) return;
    setLoading(true);
    setErrorMsg(null);
    setAuthRequired(false);

    try {
      const res = await fetch(`/api/signature/${encodeURIComponent(requestId)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (res.status === 401) {
        setAuthRequired(true);
        setData(null);
        return;
      }
      if (!res.ok) {
        setErrorMsg(json?.error || 'Não foi possível carregar a solicitação de assinatura.');
        setData(null);
        return;
      }
      setData(json as SignatureDetailResponse);
    } catch {
      setErrorMsg('Falha de comunicação ao consultar a solicitação de assinatura.');
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  useEffect(() => {
    loadRequest();
  }, [loadRequest]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!requestId) return;
    if (mode === 'sign' && !confirmed) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch('/api/signature/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          action: mode,
          intentConfirmed: mode === 'sign' ? confirmed : false,
          declineReason: mode === 'decline' ? declineReason : undefined,
          privacyMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSubmitError(json?.error || 'Falha ao registrar ação na solicitação.');
        return;
      }
      if (json?.verificationCode) {
        setVerificationCode(json.verificationCode as string);
      }
      await loadRequest();
    } catch {
      setSubmitError('Erro de conexão ao processar assinatura.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleCopyCode() {
    if (!verificationCode || typeof navigator === 'undefined') return;
    navigator.clipboard.writeText(verificationCode).then(() => {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    });
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-[#F6F8F5] px-4 py-12">
        <div className="mx-auto max-w-4xl">
          <Card className="p-8 text-center text-sm text-[#77847F]">
            Carregando envelope congelado da Assinatura 360°...
          </Card>
        </div>
      </main>
    );
  }

  if (authRequired) {
    return (
      <main className="min-h-screen bg-[#F6F8F5] px-4 py-12">
        <div className="mx-auto max-w-lg">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Lock className="h-4 w-4 text-[#176B52]" />
                Autenticação Obrigatória — Assinatura 360°
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs text-[#77847F]">
              <p>
                Para visualizar o documento congelado e registrar sua assinatura eletrônica com trilha auditável, autentique-se na plataforma.
              </p>
              <Link
                href={`/login?redirectedFrom=${encodeURIComponent(`/assinar/${requestId}`)}`}
                className="inline-flex w-full items-center justify-center rounded-md bg-[#176B52] px-4 py-2.5 text-xs font-bold text-white hover:opacity-95"
              >
                Entrar com Conta Institucional
              </Link>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  if (errorMsg || !data) {
    return (
      <main className="min-h-screen bg-[#F6F8F5] px-4 py-12">
        <div className="mx-auto max-w-lg">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-[#BB5D51]">
                <AlertTriangle className="h-4 w-4" />
                Solicitação Indisponível
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs text-[#77847F]">
              <p>{errorMsg || 'Envelope não localizado.'}</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={loadRequest}>
                  Tentar novamente
                </Button>
                <Link href="/legislativo">
                  <Button variant="secondary" size="sm">
                    Voltar ao Legislativo
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  const statusMeta = STATUS_BADGE[data.request.status] || {
    label: data.request.status,
    variant: 'neutral' as const,
  };
  const levelLabel = LEVEL_LABELS[data.policy.requiredLevel] || data.policy.requiredLevel;
  const isCompleted = data.request.status === 'signed_completed';

  return (
    <main className="min-h-screen bg-[#F6F8F5] text-[#172B27] px-4 py-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              href="/legislativo"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#176B52] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Voltar para Proposituras
            </Link>
            <h1 className="font-heading text-2xl font-extrabold tracking-tight text-[#172B27]">
              Assinatura 360° — Conferência e Coleta
            </h1>
            <p className="text-xs text-[#77847F] font-mono">
              Envelope: {data.request.id} · Hash SHA-256: {data.request.document_hash.slice(0, 20)}...
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => window.print()}
            >
              <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const manifest = {
                  envelopeId: data.request.id,
                  status: data.request.status,
                  signingMode: data.request.signing_mode,
                  integrityValid: data.integrityValid,
                  documentHash: data.request.document_hash,
                  recomputedHash: data.recomputedHash,
                  document: data.document,
                  policy: data.policy,
                  participants: data.participants,
                  artifact: data.artifact,
                  auditEvents: data.auditEvents,
                  exportedAt: new Date().toISOString(),
                };
                const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                  type: 'application/json;charset=utf-8;',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `manifesto-assinatura-${data.request.id.slice(0, 8)}.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              <Download className="h-3.5 w-3.5 mr-1" /> Manifesto JSON
            </Button>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            <Badge variant={data.integrityValid ? 'green' : 'red'}>
              {data.integrityValid ? 'Integridade Verificada' : 'Integridade Comprometida'}
            </Badge>
          </div>
        </div>

        {!data.integrityValid && (
          <div className="rounded-lg border border-red/30 bg-red/10 p-4 text-xs text-[#BB5D51] flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <strong>Alerta de Integridade:</strong> O conteúdo congelado não corresponde ao hash SHA-256 registrado na criação do envelope. A assinatura foi bloqueada por segurança.
            </div>
          </div>
        )}

        {verificationCode && (
          <div className="rounded-xl border border-green/30 bg-[#E8F3ED] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#176B52]">
              <CheckCircle2 className="h-5 w-5" />
              Assinatura Concluída e Artefato Gerado
            </div>
            <p className="text-xs text-[#172B27]">
              Guarde este código opaco de verificação pública (ele é exibido apenas uma vez — o banco armazena exclusivamente seu hash SHA-256):
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded-md border border-[#176B52]/30 bg-white px-3 py-2 font-mono text-sm font-bold text-[#172B27]">
                {verificationCode}
              </code>
              <Button variant="secondary" size="sm" onClick={handleCopyCode}>
                <Copy className="h-3.5 w-3.5 mr-1" />
                {copiedCode ? 'Copiado!' : 'Copiar Código'}
              </Button>
              <Link href={`/validar-assinatura?code=${encodeURIComponent(verificationCode)}`}>
                <Button variant="primary" size="sm">
                  Abrir Portal de Validação
                </Button>
              </Link>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Leitor do Documento Congelado */}
          <div className="lg:col-span-2 space-y-4">
            <Card>
              <CardHeader className="border-b border-line pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <FileText className="h-4 w-4 text-[#176B52]" />
                    {data.document ? `${data.document.number} — ${data.document.title}` : 'Documento Legislativo'}
                  </CardTitle>
                  {data.document?.versionNumber && (
                    <Badge variant="neutral">Versão v{data.document.versionNumber} (Congelada)</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                <div className="rounded-lg border border-line bg-[#F6F8F5] p-4 max-h-[420px] overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[#172B27] font-serif">
                  {data.document?.frozenContent || 'Conteúdo textual não disponível.'}
                </div>

                <div className="rounded-lg border border-line bg-white p-3 text-[11px] text-[#77847F] space-y-1">
                  <div>
                    <strong className="text-[#172B27]">Modalidade / Nível:</strong> {levelLabel} ·{' '}
                    <strong className="text-[#172B27]">Fluxo:</strong>{' '}
                    {SIGNING_MODE_LABELS[data.request.signing_mode] || data.request.signing_mode}
                  </div>
                  <div>
                    <strong className="text-[#172B27]">Hash SHA-256 (Conteúdo):</strong>{' '}
                    <span className="font-mono break-all">{data.request.document_hash}</span>
                  </div>
                  {data.artifact && (
                    <div className="space-y-1.5">
                      <div>
                        <strong className="text-[#172B27]">Hash do Artefato Assinado:</strong>{' '}
                        <span className="font-mono break-all">{data.artifact.signed_file_hash}</span>
                      </div>
                      {data.artifactSignedUrl && (
                        <div>
                          <a
                            href={data.artifactSignedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded bg-[#176B52] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#135843]"
                          >
                            <Download className="h-3.5 w-3.5" /> Baixar PDF Assinado (Storage Privado)
                          </a>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Trilha de Auditoria Encadeada */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Trilha de Auditoria Encadeada ({data.auditEvents.length})</CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-2">
                {data.auditEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-md border border-line bg-[#F6F8F5] p-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#176B52]">{ev.event_type}</span>
                      <span className="ml-2 text-[#77847F]">
                        {new Date(ev.timestamp).toLocaleString('pt-BR')}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[#77847F]">
                      hash: {ev.event_hash.slice(0, 14)}...
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Painel Lateral: Signatários e Formulário de Assinatura */}
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Signatários ({data.participants.length})</CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-2 text-xs">
                {data.participants.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-md border border-line p-2.5 bg-white"
                  >
                    <div>
                      <div className="font-semibold text-[#172B27]">
                        #{p.sequence_order} · {SIGNER_ROLE_LABELS[p.signer_role] || p.signer_role}
                      </div>
                      {p.signed_at && (
                        <div className="text-[10px] text-[#77847F]">
                          Assinado em {new Date(p.signed_at).toLocaleString('pt-BR')}
                        </div>
                      )}
                      {p.decline_reason && (
                        <div className="text-[10px] text-[#BB5D51]">Motivo: {p.decline_reason}</div>
                      )}
                    </div>
                    <Badge
                      variant={
                        p.status === 'signed'
                          ? 'green'
                          : p.status === 'declined'
                          ? 'red'
                          : 'blue'
                      }
                    >
                      {PARTICIPANT_STATUS_LABELS[p.status] || p.status}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>

            {data.canSign && !isCompleted && (
              <Card className="border-[#176B52]/30">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm text-[#176B52]">
                    <ShieldCheck className="h-4 w-4" />
                    Registrar Decisão
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  <form onSubmit={handleSubmit} className="space-y-3 text-xs">
                    <p className="text-[11px] text-[#77847F] leading-relaxed">
                      {data.policy.legalDisclaimer ||
                        SIGNATURE_LEGAL_DISCLAIMERS[data.policy.requiredLevel]}
                    </p>

                    <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-[#F6F8F5] p-1">
                      <button
                        type="button"
                        onClick={() => setMode('sign')}
                        className={`rounded-md py-1.5 font-semibold transition-colors ${
                          mode === 'sign' ? 'bg-white text-[#176B52] shadow-sm' : 'text-[#77847F]'
                        }`}
                      >
                        Assinar
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('decline')}
                        className={`rounded-md py-1.5 font-semibold transition-colors ${
                          mode === 'decline' ? 'bg-white text-[#BB5D51] shadow-sm' : 'text-[#77847F]'
                        }`}
                      >
                        Recusar
                      </button>
                    </div>

                    {mode === 'sign' ? (
                      <>
                        <div>
                          <label className="block font-semibold mb-1 text-[11px]">
                            Visibilidade no Portal /validar-assinatura
                          </label>
                          <Select
                            value={privacyMode}
                            onChange={(e) => setPrivacyMode(e.target.value as typeof privacyMode)}
                            options={[
                              {
                                value: 'metadata_only',
                                label: 'Metadados mínimos (Recomendado)',
                              },
                              {
                                value: 'full_authorized',
                                label: 'Metadados + Título autorizado',
                              },
                              {
                                value: 'disabled',
                                label: 'Desativar consulta pública (Restrito)',
                              },
                            ]}
                          />
                        </div>

                        <label className="flex items-start gap-2 rounded-md border border-line bg-[#F6F8F5] p-2.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={confirmed}
                            onChange={(e) => setConfirmed(e.target.checked)}
                            className="mt-0.5"
                            required
                          />
                          <span>
                            Li o documento integralmente, conferi o hash SHA-256 acima e manifesto minha vontade de assiná-lo eletronicamente.
                          </span>
                        </label>
                      </>
                    ) : (
                      <div>
                        <label className="block font-semibold mb-1 text-[11px]">
                          Justificativa da Recusa *
                        </label>
                        <Textarea
                          value={declineReason}
                          onChange={(e) => setDeclineReason(e.target.value)}
                          rows={3}
                          placeholder="Explique o ajuste necessário ou o motivo da recusa..."
                          required
                        />
                      </div>
                    )}

                    {submitError && (
                      <div className="rounded-md border border-red/30 bg-red/10 p-2.5 text-[11px] text-[#BB5D51]">
                        {submitError}
                      </div>
                    )}

                    <Button
                      type="submit"
                      variant={mode === 'decline' ? 'danger' : 'primary'}
                      disabled={
                        submitting ||
                        (mode === 'sign' && !confirmed) ||
                        (mode === 'decline' && declineReason.trim().length < 5)
                      }
                      className="w-full font-bold"
                    >
                      {submitting
                        ? 'Registrando...'
                        : mode === 'decline'
                        ? 'Recusar Assinatura'
                        : 'Confirmar e Assinar'}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            )}

            {isCompleted && !verificationCode && (
              <Card className="border-[#176B52]/30 bg-[#E8F3ED]/60">
                <CardContent className="p-4 text-xs text-[#172B27] space-y-2">
                  <div className="font-bold text-[#176B52] flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" /> Fluxo Finalizado
                  </div>
                  <p className="text-[#77847F]">
                    Todas as assinaturas necessárias já foram coletadas. Você pode conferir a integridade do hash no portal público.
                  </p>
                  <Link href="/validar-assinatura">
                    <Button variant="secondary" size="sm" className="w-full">
                      Ir para /validar-assinatura
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            )}

            {data.request.status === 'declined' && (
              <Card className="border-red/30 bg-red/5">
                <CardContent className="p-4 text-xs text-[#BB5D51] flex items-start gap-2">
                  <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>Fluxo encerrado por recusa de signatário.</span>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
