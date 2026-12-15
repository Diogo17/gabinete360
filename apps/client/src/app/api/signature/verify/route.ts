import { NextRequest, NextResponse } from 'next/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { createHash } from 'crypto';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { SIGNATURE_LEGAL_DISCLAIMERS, type SignatureLevel } from '@/lib/signature/types';

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminClient(url, serviceKey);
}

function isNotExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return true;
  return new Date(expiresAt).getTime() > Date.now();
}

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req.headers);
    const rateLimit = await checkRateLimitAsync(`signature:verify:${clientIp}`, {
      windowMs: 10 * 60 * 1000,
      maxRequests: 30,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Muitas consultas de verificação em sequência. Aguarde alguns minutos.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    const documentHash =
      typeof body?.documentHash === 'string' ? body.documentHash.trim().toLowerCase() : '';

    if (!code && !documentHash) {
      return NextResponse.json(
        { error: 'Informe o código de verificação ou o hash SHA-256 do documento.' },
        { status: 400 }
      );
    }

    if (documentHash && !/^[a-f0-9]{64}$/.test(documentHash)) {
      return NextResponse.json(
        { error: 'Hash SHA-256 inválido. Deve conter 64 caracteres hexadecimais.' },
        { status: 400 }
      );
    }

    const db = getServiceSupabase();
    if (!db) {
      return NextResponse.json(
        { error: 'Serviço público de verificação indisponível (configuração do servidor ausente).' },
        { status: 503 }
      );
    }

    let matchedArtifactId: string | null = null;
    let privacyMode: 'metadata_only' | 'disabled' | 'full_authorized' = 'metadata_only';

    if (code) {
      const codeHash = createHash('sha256').update(code.toUpperCase()).digest('hex');
      const { data: verificationRow } = await db
        .from('signature_verification_codes')
        .select('id, signature_artifact_id, privacy_mode, revoked_at, expires_at')
        .eq('public_code_hash', codeHash)
        .maybeSingle();

      if (
        verificationRow &&
        verificationRow.privacy_mode !== 'disabled' &&
        !verificationRow.revoked_at &&
        isNotExpired(verificationRow.expires_at)
      ) {
        matchedArtifactId = verificationRow.signature_artifact_id;
        privacyMode = verificationRow.privacy_mode;
      }
    }

    if (!matchedArtifactId && documentHash) {
      // Verifica correspondência tanto no hash do manifesto assinado quanto no hash SHA-256 do documento original
      const { data: directArtifact } = await db
        .from('signature_artifacts')
        .select('id')
        .eq('signed_file_hash', documentHash)
        .limit(1)
        .maybeSingle();

      let candidateArtifactId = directArtifact?.id ?? null;

      if (!candidateArtifactId) {
        const { data: reqByDocHash } = await db
          .from('signature_requests')
          .select('id')
          .eq('document_hash', documentHash)
          .eq('status', 'signed_completed')
          .order('completed_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (reqByDocHash?.id) {
          const { data: reqArtifact } = await db
            .from('signature_artifacts')
            .select('id')
            .eq('signature_request_id', reqByDocHash.id)
            .limit(1)
            .maybeSingle();
          candidateArtifactId = reqArtifact?.id ?? null;
        }
      }

      if (candidateArtifactId) {
        const { data: vcRow } = await db
          .from('signature_verification_codes')
          .select('privacy_mode, revoked_at, expires_at')
          .eq('signature_artifact_id', candidateArtifactId)
          .limit(1)
          .maybeSingle();

        if (
          vcRow &&
          vcRow.privacy_mode !== 'disabled' &&
          !vcRow.revoked_at &&
          isNotExpired(vcRow.expires_at)
        ) {
          matchedArtifactId = candidateArtifactId;
          privacyMode = vcRow.privacy_mode;
        }
      }
    }

    if (!matchedArtifactId) {
      return NextResponse.json({
        verified: false,
        message:
          'Nenhum registro público ativo encontrado para os parâmetros informados (ou consulta pública desativada/expirada).',
        legalNotice: SIGNATURE_LEGAL_DISCLAIMERS.advanced_native,
      });
    }

    const { data: artifact } = await db
      .from('signature_artifacts')
      .select('id, signature_request_id, signed_file_hash, format, signature_validation_status, generated_at')
      .eq('id', matchedArtifactId)
      .maybeSingle();

    if (!artifact) {
      return NextResponse.json({
        verified: false,
        message: 'Artefato assinado não localizado.',
        legalNotice: SIGNATURE_LEGAL_DISCLAIMERS.advanced_native,
      });
    }

    const { data: sigReq } = await db
      .from('signature_requests')
      .select('id, organization_id, document_id, policy_id, document_hash, signing_mode, status, completed_at')
      .eq('id', artifact.signature_request_id)
      .maybeSingle();

    const [{ data: policyRow }, { data: docItem }, { data: orgRow }, { data: participants }] =
      await Promise.all([
        sigReq?.policy_id
          ? db
              .from('signature_policies')
              .select('policy_name, required_level, legal_basis_reference')
              .eq('id', sigReq.policy_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        sigReq?.document_id
          ? db
              .from('legislative_items')
              .select('type, number, year, title, is_public')
              .eq('id', sigReq.document_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        sigReq?.organization_id
          ? db
              .from('organizations')
              .select('name, municipality, state')
              .eq('id', sigReq.organization_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        sigReq?.id
          ? db
              .from('signature_participants')
              .select('signer_role, status, signed_at, sequence_order')
              .eq('signature_request_id', sigReq.id)
              .order('sequence_order', { ascending: true })
          : Promise.resolve({ data: [] }),
      ]);

    const level = (policyRow?.required_level || 'advanced_native') as SignatureLevel;
    const exposeDocumentTitle =
      privacyMode === 'full_authorized' || Boolean(docItem?.is_public);

    return NextResponse.json({
      verified: true,
      message: 'Assinatura localizada e íntegra. Metadados autorizados exibidos.',
      level,
      legalNotice: SIGNATURE_LEGAL_DISCLAIMERS[level],
      artifact: {
        id: artifact.id,
        signed_file_hash: artifact.signed_file_hash,
        format: artifact.format,
        signature_validation_status: artifact.signature_validation_status,
        generated_at: artifact.generated_at,
      },
      requestSummary: sigReq
        ? {
            document_hash: sigReq.document_hash,
            signing_mode: sigReq.signing_mode,
            status: sigReq.status,
            completed_at: sigReq.completed_at,
            organization: orgRow
              ? `${orgRow.name}${orgRow.municipality ? ` (${orgRow.municipality}/${orgRow.state || ''})` : ''}`
              : null,
          }
        : null,
      documentSummary: docItem
        ? {
            type: docItem.type,
            number: docItem.number,
            year: docItem.year,
            title: exposeDocumentTitle ? docItem.title : 'Documento de circulação interna (título oculto pela política de privacidade)',
          }
        : null,
      signersSummary: (participants ?? []).map((p) => ({
        signer_role: p.signer_role,
        status: p.status,
        signed_at: p.signed_at,
      })),
    });
  } catch {
    return NextResponse.json({ error: 'Falha ao processar verificação.' }, { status: 400 });
  }
}
