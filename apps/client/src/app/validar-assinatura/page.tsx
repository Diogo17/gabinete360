'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from '@gabinete360/ui';
import { CheckCircle2, FileSearch, Printer, ShieldAlert, ShieldCheck, Upload } from 'lucide-react';

const LEVEL_LABELS: Record<string, string> = {
  simple: 'Eletrônica Simples',
  advanced_native: 'Eletrônica Avançada Nativa',
  qualified_icp_brasil: 'Qualificada ICP-Brasil',
  govbr_advanced: 'Avançada Gov.br',
};

const VALIDATION_STATUS_LABELS: Record<string, string> = {
  valid: 'Assinatura Válida e Íntegra',
  revoked: 'Revogada',
  expired: 'Expirada',
  invalid: 'Inválida',
};

const SIGNER_ROLE_LABELS: Record<string, string> = {
  parliamentarian: 'Titular / Parlamentar',
  chief_of_staff: 'Chefia de Gabinete',
  advisor: 'Assessor(a) Parlamentar',
  staff: 'Equipe Técnica',
  intern: 'Estagiário(a)',
};

const SIGNER_STATUS_LABELS: Record<string, string> = {
  signed: 'Assinado',
  declined: 'Recusado',
  pending: 'Pendente',
  ready: 'Aguardando',
};

interface VerificationResult {
  verified: boolean;
  message: string;
  level?: string;
  legalNotice?: string;
  artifact?: {
    id: string;
    signed_file_hash: string;
    format: string;
    signature_validation_status: string;
    generated_at: string;
  };
  requestSummary?: {
    document_hash: string;
    signing_mode: string;
    status: string;
    completed_at: string | null;
    organization: string | null;
  } | null;
  documentSummary?: {
    type: string;
    number: string;
    year: number;
    title: string;
  } | null;
  signersSummary?: Array<{
    signer_role: string;
    status: string;
    signed_at: string | null;
  }>;
}

export default function ValidarAssinaturaPage() {
  const [code, setCode] = useState('');
  const [documentHash, setDocumentHash] = useState('');
  const [loading, setLoading] = useState(false);
  const [hashingFile, setHashingFile] = useState(false);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runVerification = useCallback(async (targetCode: string, targetHash: string) => {
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch('/api/signature/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: targetCode, documentHash: targetHash }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Erro ao verificar assinatura.');
      } else {
        setResult(data as VerificationResult);
      }
    } catch {
      setError('Erro de conexão ao consultar o serviço de verificação.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const queryCode = new URLSearchParams(window.location.search).get('code')?.trim() || '';
    const queryHash = new URLSearchParams(window.location.search).get('hash')?.trim() || '';
    if (queryCode) setCode(queryCode);
    if (queryHash) setDocumentHash(queryHash);
    if (queryCode || queryHash) {
      runVerification(queryCode, queryHash);
    }
  }, [runVerification]);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    await runVerification(code, documentHash);
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || typeof crypto === 'undefined' || !crypto.subtle) return;
    setHashingFile(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      setDocumentHash(hex);
    } catch {
      setError('Não foi possível calcular o hash SHA-256 deste arquivo.');
    } finally {
      setHashingFile(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F6F8F5] text-[#172B27] px-4 py-12">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#176B52]">
              Transparência & Integridade
            </span>
            <h1 className="font-heading text-2xl font-extrabold tracking-tight text-[#172B27]">
              Portal de Validação — Assinatura 360°
            </h1>
          </div>
          <Link href="/portal">
            <Button variant="outline" size="sm">
              Portal Público
            </Button>
          </Link>
        </div>

        <p className="text-xs text-[#77847F] leading-relaxed">
          Consulte a integridade e os metadados autorizados de um documento assinado no Gabinete Digital 360°.
          Documentos marcados como restritos não são expostos publicamente.
        </p>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileSearch className="h-4 w-4 text-[#176B52]" />
              Consultar Autenticidade
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5">
            <form onSubmit={handleVerify} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold mb-1">Código de Verificação (Opaco / QR)</label>
                <Input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Ex.: K7M9P2..."
                  className="font-mono"
                />
              </div>

              <div className="text-center text-[11px] text-[#77847F]">ou compare por hash SHA-256</div>

              <div>
                <label className="block font-semibold mb-1">Hash SHA-256 do Arquivo</label>
                <Input
                  type="text"
                  value={documentHash}
                  onChange={(e) => setDocumentHash(e.target.value)}
                  placeholder="64 caracteres hexadecimais"
                  className="font-mono text-xs"
                />
                <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[#176B52] hover:underline">
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {hashingFile
                      ? 'Calculando SHA-256 localmente...'
                      : 'Calcular SHA-256 de um arquivo local (sem upload)'}
                  </span>
                  <input type="file" onChange={handleFileSelect} className="sr-only" />
                </label>
              </div>

              <Button type="submit" variant="primary" disabled={loading} className="w-full font-bold">
                <ShieldCheck className="h-4 w-4 mr-1.5" />
                {loading ? 'Verificando...' : 'Verificar Assinatura'}
              </Button>
            </form>
          </CardContent>
        </Card>

        {error && (
          <div className="rounded-lg border border-red/30 bg-red/10 p-4 text-xs text-[#BB5D51] flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <Card className={result.verified ? 'border-[#176B52]/30' : 'border-line'}>
            <CardContent className="p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  {result.verified ? (
                    <CheckCircle2 className="h-5 w-5 text-[#176B52]" />
                  ) : (
                    <ShieldAlert className="h-5 w-5 text-[#C78C38]" />
                  )}
                  <span>{result.message}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => window.print()}>
                    <Printer className="h-3.5 w-3.5 mr-1" /> Imprimir Comprovante
                  </Button>
                  <Badge variant={result.verified ? 'green' : 'amber'}>
                    {result.verified ? 'Válido' : 'Não Encontrado'}
                  </Badge>
                </div>
              </div>

              {result.documentSummary && (
                <div className="rounded-lg border border-line bg-[#F6F8F5] p-3 space-y-1">
                  <div className="font-bold text-[#172B27]">
                    {result.documentSummary.number} ({result.documentSummary.year}) —{' '}
                    {result.documentSummary.title}
                  </div>
                  {result.requestSummary?.organization && (
                    <div className="text-[#77847F]">Órgão / Gabinete: {result.requestSummary.organization}</div>
                  )}
                </div>
              )}

              {result.artifact && (
                <div className="rounded-lg border border-line bg-white p-3 space-y-1 text-[11px] text-[#77847F]">
                  <div>
                    <strong className="text-[#172B27]">Nível Aplicado:</strong>{' '}
                    <span>{LEVEL_LABELS[result.level || 'advanced_native'] || result.level || 'Eletrônica Avançada Nativa'}</span> ·{' '}
                    <strong className="text-[#172B27]">Status:</strong>{' '}
                    {VALIDATION_STATUS_LABELS[result.artifact.signature_validation_status] ||
                      result.artifact.signature_validation_status}
                  </div>
                  <div>
                    <strong className="text-[#172B27]">Hash do Artefato:</strong>{' '}
                    <span className="font-mono break-all">{result.artifact.signed_file_hash}</span>
                  </div>
                  <div>
                    <strong className="text-[#172B27]">Gerado em:</strong>{' '}
                    {new Date(result.artifact.generated_at).toLocaleString('pt-BR')}
                  </div>
                </div>
              )}

              {result.signersSummary && result.signersSummary.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-[#172B27]">Signatários Registrados:</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {result.signersSummary.map((s, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-line bg-[#F6F8F5] px-2.5 py-2 flex items-center justify-between text-[11px]"
                      >
                        <span className="font-medium">{SIGNER_ROLE_LABELS[s.signer_role] || s.signer_role}</span>
                        <Badge variant={s.status === 'signed' ? 'green' : 'neutral'}>
                          {SIGNER_STATUS_LABELS[s.status] || s.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.legalNotice && (
                <p className="border-t border-line pt-3 text-[11px] text-[#77847F]">
                  {result.legalNotice}
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
