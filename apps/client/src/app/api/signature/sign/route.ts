import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { createClient as createAdminSupabase } from '@supabase/supabase-js';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { buildOfficialPdfBuffer } from '@/lib/signature/pdf-artifact';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { withSpan } from '@/lib/telemetry';
import { requireModuleEnabled } from '@/lib/tenant/entitlements';
import {
  buildMinimizedEvidence,
  computeDocumentHash,
  createChainedAuditEvent,
  generateOpaqueVerificationCode,
} from '@/lib/signature/orchestrator';
import { verifyWithExternalProvider } from '@/lib/signature/provider-adapters';
import { SIGNATURE_LEGAL_DISCLAIMERS, type SignatureLevel } from '@/lib/signature/types';

const PRE_SIGNED_ELIGIBLE_ITEM_STATUSES = new Set([
  'draft',
  'generated',
  'needs_review',
  'reviewed',
  'approved',
  'ready_to_sign',
]);

const SignActionSchema = z.object({
  requestId: z.string().uuid('requestId inválido.'),
  action: z.enum(['sign', 'decline']).default('sign'),
  intentConfirmed: z.boolean().default(false),
  declineReason: z.string().trim().max(500).optional(),
  privacyMode: z.enum(['metadata_only', 'disabled', 'full_authorized']).default('metadata_only'),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Não autorizado. Faça login para assinar este documento.' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const parsed = SignActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parâmetros inválidos.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { requestId, action, intentConfirmed, declineReason, privacyMode } = parsed.data;

    if (action === 'sign' && !intentConfirmed) {
      return NextResponse.json(
        { error: 'Confirme que leu o documento integralmente antes de assinar.' },
        { status: 400 }
      );
    }

    if (action === 'decline' && (!declineReason || declineReason.trim().length < 5)) {
      return NextResponse.json(
        { error: 'Informe a justificativa da recusa (mínimo 5 caracteres).' },
        { status: 400 }
      );
    }

    const rateLimit = await checkRateLimitAsync(`signature:sign:${user.id}`, {
      windowMs: 60 * 1000,
      maxRequests: 20,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Muitas tentativas de assinatura em sequência. Aguarde um minuto.' },
        { status: 429 }
      );
    }

    const { data: requestRow } = await supabase
      .from('signature_requests')
      .select(
        'id, organization_id, document_id, document_version_id, policy_id, document_hash, signing_mode, status, expires_at'
      )
      .eq('id', requestId)
      .maybeSingle();

    if (!requestRow) {
      return NextResponse.json(
        { error: 'Solicitação de assinatura não encontrada.' },
        { status: 404 }
      );
    }

    const { data: membership } = await supabase
      .from('memberships')
      .select('id, role')
      .eq('organization_id', requestRow.organization_id)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle();

    if (!membership) {
      return NextResponse.json(
        { error: 'Acesso negado a este gabinete.' },
        { status: 403 }
      );
    }

    const modCheck = await requireModuleEnabled(requestRow.organization_id, 'legislative');
    if (!modCheck.ok) {
      return NextResponse.json({ error: modCheck.error }, { status: modCheck.status });
    }

    if (requestRow.expires_at && new Date(requestRow.expires_at).getTime() <= Date.now()) {
      await supabase
        .from('signature_requests')
        .update({ status: 'expired' })
        .eq('id', requestId);
      return NextResponse.json(
        { error: 'Esta solicitação de assinatura expirou.' },
        { status: 409 }
      );
    }

    if (requestRow.status !== 'ready_to_sign' && requestRow.status !== 'signed_partially') {
      return NextResponse.json(
        { error: `Esta solicitação não aceita mais assinaturas (status atual: ${requestRow.status}).` },
        { status: 409 }
      );
    }

    const [{ data: docVersion }, { data: policyRow }, { data: participants }, { data: lastAudit }] =
      await Promise.all([
        requestRow.document_version_id
          ? supabase
              .from('document_versions')
              .select('id, content')
              .eq('id', requestRow.document_version_id)
              .eq('organization_id', requestRow.organization_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        requestRow.policy_id
          ? supabase
              .from('signature_policies')
              .select('id, required_level')
              .eq('id', requestRow.policy_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from('signature_participants')
          .select('id, user_id, signer_role, sequence_order, status')
          .eq('signature_request_id', requestId)
          .order('sequence_order', { ascending: true }),
        supabase
          .from('signature_audit_events')
          .select('event_hash')
          .eq('signature_request_id', requestId)
          .order('timestamp', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    const requiredLevel = (policyRow?.required_level || 'advanced_native') as SignatureLevel;
    if (requiredLevel === 'qualified_icp_brasil' || requiredLevel === 'govbr_advanced') {
      const extRes = await verifyWithExternalProvider(
        requiredLevel === 'qualified_icp_brasil' ? 'icp_brasil_provider' : 'govbr_provider',
        requestRow.document_hash
      );
      if (!extRes.verified) {
        return NextResponse.json(
          { error: extRes.reason || 'Provedor externo qualificado não configurado.' },
          { status: 422 }
        );
      }
    }

    // Impede assinatura se versão congelada ausente ou adulterada (integrity_invalid)
    const computedHash = docVersion?.content ? computeDocumentHash(docVersion.content) : null;
    if (!computedHash || computedHash !== requestRow.document_hash) {
      const tamperEvent = createChainedAuditEvent({
        id: randomUUID(),
        signatureRequestId: requestId,
        actorId: user.id,
        eventType: 'integrity_validation_failed',
        metadataMinimized: {
          expectedHash: requestRow.document_hash,
          computedHash,
        },
        previousEventHash: lastAudit?.event_hash ?? null,
      });

      await supabase
        .from('signature_requests')
        .update({ status: 'integrity_invalid' })
        .eq('id', requestId);

      await supabase.from('signature_audit_events').insert({
        id: tamperEvent.id,
        organization_id: requestRow.organization_id,
        signature_request_id: requestId,
        actor_id: user.id,
        event_type: tamperEvent.eventType,
        timestamp: tamperEvent.timestamp,
        metadata_minimized: tamperEvent.metadataMinimized,
        previous_event_hash: tamperEvent.previousEventHash,
        event_hash: tamperEvent.eventHash,
      });

      return NextResponse.json(
        {
          error:
            'Integridade comprometida: o conteúdo congelado não corresponde ao hash SHA-256 original.',
        },
        { status: 409 }
      );
    }

    const participantList = participants ?? [];
    const participant = participantList.find(
      (p) => p.user_id === user.id && p.status !== 'signed' && p.status !== 'declined'
    );

    if (!participant) {
      return NextResponse.json(
        { error: 'Você não possui assinatura pendente nesta solicitação.' },
        { status: 403 }
      );
    }

    if (
      action === 'sign' &&
      requestRow.signing_mode === 'sequential' &&
      participantList.some(
        (other) => other.sequence_order < participant.sequence_order && other.status !== 'signed'
      )
    ) {
      return NextResponse.json(
        { error: 'Fluxo sequencial: aguarde a assinatura dos signatários anteriores.' },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();

    if (action === 'decline') {
      const { error: partDeclineErr } = await supabase
        .from('signature_participants')
        .update({
          status: 'declined',
          declined_at: nowIso,
          decline_reason: declineReason!.trim(),
        })
        .eq('id', participant.id);

      if (partDeclineErr) {
        return NextResponse.json(
          { error: 'Falha ao registrar recusa do participante.', details: partDeclineErr.message },
          { status: 500 }
        );
      }

      const { error: reqDeclineErr } = await supabase
        .from('signature_requests')
        .update({ status: 'declined' })
        .eq('id', requestId);

      if (reqDeclineErr) {
        return NextResponse.json(
          { error: 'Falha ao atualizar status da solicitação de assinatura.', details: reqDeclineErr.message },
          { status: 500 }
        );
      }

      const declineEvent = createChainedAuditEvent({
        id: randomUUID(),
        signatureRequestId: requestId,
        actorId: user.id,
        eventType: 'signature_declined',
        metadataMinimized: {
          participantId: participant.id,
          signerRole: participant.signer_role,
          reason: declineReason!.trim(),
        },
        previousEventHash: lastAudit?.event_hash ?? null,
      });

      const { error: declineAuditErr } = await supabase.from('signature_audit_events').insert({
        id: declineEvent.id,
        organization_id: requestRow.organization_id,
        signature_request_id: requestId,
        actor_id: user.id,
        event_type: declineEvent.eventType,
        timestamp: declineEvent.timestamp,
        metadata_minimized: declineEvent.metadataMinimized,
        previous_event_hash: declineEvent.previousEventHash,
        event_hash: declineEvent.eventHash,
      });

      if (declineAuditErr) {
        return NextResponse.json(
          { error: 'Falha ao registrar evento de recusa na trilha de auditoria.', details: declineAuditErr.message },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        status: 'declined',
        auditEvent: declineEvent,
      });
    }

    // Fluxo de assinatura eletrônica real com captura de evidência minimizada
    return await withSpan(
      'signature.request.sign',
      {
        'tenant.organization_id': requestRow.organization_id,
        'signature.request_id': requestId,
        'signature.level': requiredLevel,
      },
      async () => {
        const intentText = `Li o documento integralmente (${requestRow.document_hash.slice(0, 12)}) e concordo em assiná-lo eletronicamente.`;
        const ipAddress = getClientIp(req.headers);
        const userAgent = req.headers.get('user-agent') || undefined;

        const evidence = buildMinimizedEvidence({
          signatureRequestId: requestId,
          participantId: participant.id,
          authenticationMethod: 'supabase_session',
          intentConfirmationText: intentText,
          ipAddress,
          userAgent,
          documentHash: requestRow.document_hash,
        });

        const { error: evidenceErr } = await supabase.from('signature_evidence').insert({
          signature_request_id: requestId,
          participant_id: participant.id,
          evidence_type: requiredLevel === 'simple' ? 'simple_intent' : 'advanced_native_intent',
          evidence_reference: `participant:${participant.id}`,
          evidence_hash: evidence.evidenceHash,
          metadata_minimized: evidence.metadataMinimized,
          captured_at: evidence.capturedAt,
        });

        if (evidenceErr) {
          return NextResponse.json(
            { error: 'Falha ao gravar evidência criptográfica da assinatura.', details: evidenceErr.message },
            { status: 500 }
          );
        }

        const { error: signPartErr } = await supabase
          .from('signature_participants')
          .update({
            status: 'signed',
            signed_at: nowIso,
            authentication_method: 'supabase_session',
            identity_verification_status: 'verified',
          })
          .eq('id', participant.id);

        if (signPartErr) {
          return NextResponse.json(
            { error: 'Falha ao atualizar status do signatário.', details: signPartErr.message },
            { status: 500 }
          );
        }

        const signedEvent = createChainedAuditEvent({
          id: randomUUID(),
          signatureRequestId: requestId,
          actorId: user.id,
          eventType: 'participant_signed',
          metadataMinimized: {
            participantId: participant.id,
            signerRole: participant.signer_role,
            evidenceHash: evidence.evidenceHash,
            level: requiredLevel,
          },
          previousEventHash: lastAudit?.event_hash ?? null,
        });

        const { error: signedAuditErr } = await supabase.from('signature_audit_events').insert({
          id: signedEvent.id,
          organization_id: requestRow.organization_id,
          signature_request_id: requestId,
          actor_id: user.id,
          event_type: signedEvent.eventType,
          timestamp: signedEvent.timestamp,
          metadata_minimized: signedEvent.metadataMinimized,
          previous_event_hash: signedEvent.previousEventHash,
          event_hash: signedEvent.eventHash,
        });

        if (signedAuditErr) {
          return NextResponse.json(
            { error: 'Falha ao registrar trilha de auditoria da assinatura.', details: signedAuditErr.message },
            { status: 500 }
          );
        }

        const { data: updatedParticipants } = await supabase
          .from('signature_participants')
          .select('id, status')
          .eq('signature_request_id', requestId);

        const allSigned = Boolean(
          updatedParticipants &&
            updatedParticipants.length > 0 &&
            updatedParticipants.every((p) => p.status === 'signed')
        );

        if (!allSigned) {
          await supabase
            .from('signature_requests')
            .update({ status: 'signed_partially' })
            .eq('id', requestId);

          return NextResponse.json({
            success: true,
            status: 'signed_partially',
            legalNotice: SIGNATURE_LEGAL_DISCLAIMERS[requiredLevel],
            auditEvent: signedEvent,
          });
        }

        // Conclusão do fluxo: gera PDF carimbado em signed-artifacts + código opaco de validação
        const { rawCode, codeHash } = generateOpaqueVerificationCode();
        const signedManifestHash = computeDocumentHash(
          JSON.stringify({
            signatureRequestId: requestId,
            documentHash: requestRow.document_hash,
            finalEvidenceHash: evidence.evidenceHash,
            completedAt: nowIso,
            requiredLevel,
          })
        );

        let artifactFileId = `manifest://${requestId}`;
        let artifactHash = signedManifestHash;
        let artifactFormat = 'json-manifest';

        const adminUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const adminKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        if (adminUrl && adminKey) {
          try {
            const adminClient = createAdminSupabase(adminUrl, adminKey);
            const { data: itemMeta } = await supabase
              .from('legislative_items')
              .select('title, number, year, content')
              .eq('id', requestRow.document_id)
              .maybeSingle();

            const pdfPayload = buildOfficialPdfBuffer({
              institutionName: 'Gabinete 360° · Câmara Municipal Digital',
              documentTitle: itemMeta?.title || `Documento ${requestRow.document_id}`,
              subtitle: itemMeta ? `Número ${itemMeta.number}/${itemMeta.year} · Nível ${requiredLevel}` : undefined,
              bodyText: docVersion?.content || itemMeta?.content || `Documento autenticado sob hash ${requestRow.document_hash}.`,
              verificationCode: rawCode,
              documentHash: requestRow.document_hash,
              timestampIso: nowIso,
            });

            const year = new Date().getFullYear();
            const storagePath = `${requestRow.organization_id}/signatures/${year}/${requestId}.pdf`;
            const { error: uploadErr } = await adminClient.storage
              .from('signed-artifacts')
              .upload(storagePath, pdfPayload.buffer, {
                contentType: 'application/pdf',
                upsert: true,
              });

            if (!uploadErr) {
              artifactFileId = `signed-artifacts/${storagePath}`;
              artifactHash = pdfPayload.sha256;
              artifactFormat = 'pdf-stamped';
            }
          } catch {
            // Mantém fallback json-manifest se Storage falhar em ambiente sem bucket
          }
        }

        const { data: artifactRow, error: artifactErr } = await supabase
          .from('signature_artifacts')
          .insert({
            signature_request_id: requestId,
            signed_file_id: artifactFileId,
            signed_file_hash: artifactHash,
            format: artifactFormat,
            signature_validation_status: 'valid',
            generated_at: nowIso,
          })
          .select('id, signed_file_id, signed_file_hash, format, signature_validation_status, generated_at')
          .single();

        if (artifactErr || !artifactRow) {
          return NextResponse.json(
            { error: 'Falha ao gerar artefato assinado.', details: artifactErr?.message },
            { status: 500 }
          );
        }

        const { error: codeErr } = await supabase.from('signature_verification_codes').insert({
          signature_artifact_id: artifactRow.id,
          public_code_hash: codeHash,
          privacy_mode: privacyMode,
        });

        if (codeErr) {
          return NextResponse.json(
            { error: 'Falha ao emitir código de verificação público.', details: codeErr.message },
            { status: 500 }
          );
        }

        const completedEvent = createChainedAuditEvent({
          id: randomUUID(),
          signatureRequestId: requestId,
          actorId: user.id,
          eventType: 'signature_completed',
          metadataMinimized: {
            artifactId: artifactRow.id,
            signedFileHash: signedManifestHash,
            privacyMode,
            requiredLevel,
          },
          previousEventHash: signedEvent.eventHash,
        });

        const { error: completedAuditErr } = await supabase.from('signature_audit_events').insert({
          id: completedEvent.id,
          organization_id: requestRow.organization_id,
          signature_request_id: requestId,
          actor_id: user.id,
          event_type: completedEvent.eventType,
          timestamp: completedEvent.timestamp,
          metadata_minimized: completedEvent.metadataMinimized,
          previous_event_hash: completedEvent.previousEventHash,
          event_hash: completedEvent.eventHash,
        });

        if (completedAuditErr) {
          return NextResponse.json(
            { error: 'Falha ao registrar conclusão da assinatura na auditoria.', details: completedAuditErr.message },
            { status: 500 }
          );
        }

        const { error: reqCompletedErr } = await supabase
          .from('signature_requests')
          .update({ status: 'signed_completed', completed_at: nowIso })
          .eq('id', requestId);

        if (reqCompletedErr) {
          return NextResponse.json(
            { error: 'Falha ao finalizar solicitação de assinatura.', details: reqCompletedErr.message },
            { status: 500 }
          );
        }

        const { data: docItem } = await supabase
          .from('legislative_items')
          .select('status')
          .eq('id', requestRow.document_id)
          .maybeSingle();

        if (docItem && PRE_SIGNED_ELIGIBLE_ITEM_STATUSES.has(docItem.status)) {
          const { error: itemErr } = await supabase
            .from('legislative_items')
            .update({ status: 'signed', updated_at: nowIso })
            .eq('id', requestRow.document_id)
            .eq('organization_id', requestRow.organization_id);
          if (itemErr) {
            return NextResponse.json(
              { error: 'Falha ao atualizar status da propositura após assinatura.', details: itemErr.message },
              { status: 500 }
            );
          }
        }

        return NextResponse.json({
          success: true,
          status: 'signed_completed',
          verificationCode: rawCode,
          artifact: artifactRow,
          legalNotice: SIGNATURE_LEGAL_DISCLAIMERS[requiredLevel],
          auditEvent: completedEvent,
        });
      }
    );
  } catch {
    return NextResponse.json(
      { error: 'Falha ao processar assinatura eletrônica.' },
      { status: 500 }
    );
  }
}
