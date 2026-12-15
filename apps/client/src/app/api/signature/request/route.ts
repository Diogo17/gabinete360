import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { checkRateLimitAsync } from '@/lib/rate-limit';
import { withSpan } from '@/lib/telemetry';
import {
  computeDocumentHash,
  createChainedAuditEvent,
  evaluateSignaturePolicy,
} from '@/lib/signature/orchestrator';
import { verifyWithExternalProvider } from '@/lib/signature/provider-adapters';
import type { SignatureLevel, SignaturePolicy } from '@/lib/signature/types';

const PRE_SIGN_ELIGIBLE_ITEM_STATUSES = new Set([
  'draft',
  'generated',
  'needs_review',
  'reviewed',
  'approved',
]);

const ParticipantInputSchema = z.object({
  userId: z.string().uuid().optional(),
  externalSignerName: z.string().trim().min(2).max(160).optional(),
  externalSignerEmail: z.string().trim().email().optional(),
  signerRole: z.string().trim().min(2).max(80).default('parliamentarian'),
  sequenceOrder: z.number().int().min(1).max(20).default(1),
});

const SignatureRequestSchema = z.object({
  organizationId: z.string().uuid('organizationId inválido.'),
  documentId: z.string().uuid('documentId inválido (UUID da propositura obrigatório).'),
  content: z
    .string()
    .trim()
    .min(10, 'O conteúdo congelado do documento deve ter ao menos 10 caracteres.')
    .max(100000),
  requestedLevel: z
    .enum(['simple', 'advanced_native', 'qualified', 'qualified_icp_brasil', 'govbr_advanced'])
    .default('advanced_native'),
  signingMode: z.enum(['single', 'sequential', 'parallel']).default('single'),
  expiresInHours: z.number().int().min(1).max(24 * 90).optional().default(168),
  participants: z.array(ParticipantInputSchema).max(10).optional(),
});

function normalizeSignatureLevel(
  level: 'simple' | 'advanced_native' | 'qualified' | 'qualified_icp_brasil' | 'govbr_advanced'
): SignatureLevel {
  if (level === 'qualified') return 'qualified_icp_brasil';
  return level;
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Não autorizado. Autentique-se para solicitar assinatura.' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const parsed = SignatureRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parâmetros inválidos.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { organizationId, documentId, content, requestedLevel, signingMode, expiresInHours, participants } =
      parsed.data;
    const normalizedLevel = normalizeSignatureLevel(requestedLevel);

    const { data: membership } = await supabase
      .from('memberships')
      .select('id, role')
      .eq('organization_id', organizationId)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle();

    if (!membership) {
      return NextResponse.json(
        { error: 'Acesso negado a este gabinete.' },
        { status: 403 }
      );
    }

    const rateLimit = await checkRateLimitAsync(`signature:request:${organizationId}:${user.id}`, {
      windowMs: 60 * 1000,
      maxRequests: 20,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Limite de solicitações de assinatura atingido. Aguarde alguns segundos.' },
        { status: 429 }
      );
    }

    const documentHash = computeDocumentHash(content);

    // Nunca simular ICP-Brasil ou Gov.br se provedor externo homologado não estiver configurado
    if (normalizedLevel === 'qualified_icp_brasil' || normalizedLevel === 'govbr_advanced') {
      const providerRes = await verifyWithExternalProvider(
        normalizedLevel === 'qualified_icp_brasil' ? 'icp_brasil_provider' : 'govbr_provider',
        documentHash
      );
      if (!providerRes.verified) {
        return NextResponse.json(
          {
            error:
              providerRes.reason ||
              `Nível ${normalizedLevel} requer provedor externo homologado configurado.`,
          },
          { status: 422 }
        );
      }
    }

    // 1. Confirma que o documento pertence à organização ativa
    const { data: docItem, error: docErr } = await supabase
      .from('legislative_items')
      .select('id, type, status')
      .eq('id', documentId)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (docErr || !docItem) {
      return NextResponse.json(
        { error: 'Propositura/documento não encontrado neste gabinete.' },
        { status: 404 }
      );
    }

    // 2. Congela versão imutável em document_versions para assinatura
    const { data: latestVersion } = await supabase
      .from('document_versions')
      .select('version_number')
      .eq('document_id', documentId)
      .eq('organization_id', organizationId)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextVersionNumber = (latestVersion?.version_number ?? 0) + 1;
    const { data: frozenVersion, error: versionErr } = await supabase
      .from('document_versions')
      .insert({
        document_id: documentId,
        organization_id: organizationId,
        version_number: nextVersionNumber,
        content,
        created_by: user.id,
      })
      .select('id, version_number')
      .single();

    if (versionErr || !frozenVersion) {
      return NextResponse.json(
        { error: 'Falha ao congelar versão do documento para assinatura.', details: versionErr?.message },
        { status: 500 }
      );
    }

    // 3. Resolve ou cria política aplicável em signature_policies
    interface PolicyRow {
      id: string;
      organization_id: string;
      policy_name: string;
      document_type: string;
      required_level: SignatureLevel;
      required_authentication: string;
      accepted_by_recipient: boolean;
    }

    let policyRow: PolicyRow | null = null;

    const { data: existingPolicy } = await supabase
      .from('signature_policies')
      .select(
        'id, organization_id, policy_name, document_type, required_level, required_authentication, accepted_by_recipient'
      )
      .eq('organization_id', organizationId)
      .eq('document_type', docItem.type)
      .eq('required_level', normalizedLevel)
      .eq('active', true)
      .limit(1)
      .maybeSingle();

    if (existingPolicy) {
      policyRow = existingPolicy as PolicyRow;
    } else {
      const { data: createdPolicy } = await supabase
        .from('signature_policies')
        .insert({
          organization_id: organizationId,
          policy_name: `Política ${docItem.type} (${normalizedLevel})`,
          document_type: docItem.type,
          required_level: normalizedLevel,
          required_authentication: 'session_reauth',
          accepted_by_recipient: false,
          legal_basis_reference: 'Lei nº 14.063/2020',
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
          active: true,
        })
        .select(
          'id, organization_id, policy_name, document_type, required_level, required_authentication, accepted_by_recipient'
        )
        .maybeSingle();

      if (createdPolicy) {
        policyRow = createdPolicy as PolicyRow;
      }
    }

    const mappedPolicy: SignaturePolicy | null = policyRow
      ? {
          id: policyRow.id,
          organizationId: policyRow.organization_id,
          policyName: policyRow.policy_name,
          documentType: policyRow.document_type,
          requiredLevel: policyRow.required_level,
          requiredAuthentication: policyRow.required_authentication,
          acceptedByRecipient: policyRow.accepted_by_recipient,
        }
      : null;

    const policyEval = evaluateSignaturePolicy(mappedPolicy, normalizedLevel);
    const requestId = randomUUID();
    const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString();

    // 4. Persiste signature_requests usando exatamente as colunas oficiais da migration 007
    const { error: insertError } = await withSpan(
      'signature.request.create',
      {
        'tenant.organization_id': organizationId,
        'signature.requested_level': normalizedLevel,
        'signature.signing_mode': signingMode,
      },
      async () =>
        supabase.from('signature_requests').insert({
          id: requestId,
          organization_id: organizationId,
          document_id: documentId,
          document_version_id: frozenVersion.id,
          policy_id: policyRow?.id ?? null,
          document_hash: documentHash,
          signing_mode: signingMode,
          status: 'ready_to_sign',
          requested_by: user.id,
          expires_at: expiresAt,
        })
    );

    if (insertError) {
      return NextResponse.json(
        { error: 'Falha ao persistir solicitação de assinatura.', details: insertError.message },
        { status: 500 }
      );
    }

    // 5. Persiste participantes em signature_participants
    const nowIso = new Date().toISOString();
    const participantsToInsert =
      participants && participants.length > 0
        ? participants.map((p, index) => ({
            signature_request_id: requestId,
            user_id: p.userId ?? null,
            external_signer_identity:
              !p.userId && (p.externalSignerName || p.externalSignerEmail)
                ? { name: p.externalSignerName || null, email: p.externalSignerEmail || null }
                : null,
            signer_role: p.signerRole,
            sequence_order: p.sequenceOrder ?? index + 1,
            status: 'invited',
            invited_at: nowIso,
          }))
        : [
            {
              signature_request_id: requestId,
              user_id: user.id,
              external_signer_identity: null,
              signer_role: membership.role || 'parliamentarian',
              sequence_order: 1,
              status: 'invited',
              invited_at: nowIso,
            },
          ];

    const { error: partErr } = await supabase
      .from('signature_participants')
      .insert(participantsToInsert);

    if (partErr) {
      return NextResponse.json(
        { error: 'Solicitação criada, mas falhou ao registrar participantes.', details: partErr.message },
        { status: 500 }
      );
    }

    // 6. Registra evento encadeado inicial em signature_audit_events
    const auditEvent = createChainedAuditEvent({
      id: randomUUID(),
      signatureRequestId: requestId,
      actorId: user.id,
      eventType: 'signature_request_created',
      metadataMinimized: {
        documentId,
        documentVersionId: frozenVersion.id,
        versionNumber: frozenVersion.version_number,
        requestedLevel: normalizedLevel,
        signingMode,
        documentHash,
      },
      previousEventHash: null,
    });

    await supabase.from('signature_audit_events').insert({
      id: auditEvent.id,
      organization_id: organizationId,
      signature_request_id: requestId,
      actor_id: user.id,
      event_type: auditEvent.eventType,
      timestamp: auditEvent.timestamp,
      metadata_minimized: auditEvent.metadataMinimized,
      previous_event_hash: auditEvent.previousEventHash,
      event_hash: auditEvent.eventHash,
    });

    if (PRE_SIGN_ELIGIBLE_ITEM_STATUSES.has(docItem.status)) {
      await supabase
        .from('legislative_items')
        .update({ status: 'ready_to_sign', updated_at: nowIso })
        .eq('id', documentId)
        .eq('organization_id', organizationId);
    }

    return NextResponse.json({
      signatureRequestId: requestId,
      signingUrl: `/assinar/${requestId}`,
      documentId,
      documentVersionId: frozenVersion.id,
      versionNumber: frozenVersion.version_number,
      documentHash,
      signingMode,
      requestedLevel: normalizedLevel,
      disclaimer: policyEval.disclaimer,
      warnings: policyEval.warnings,
      auditEvent,
    });
  } catch {
    return NextResponse.json(
      { error: 'Falha ao criar solicitação de assinatura.' },
      { status: 400 }
    );
  }
}
