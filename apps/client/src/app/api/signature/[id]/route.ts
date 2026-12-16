import { NextRequest, NextResponse } from 'next/server';
import { createClient as createAdminSupabase } from '@supabase/supabase-js';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { computeDocumentHash } from '@/lib/signature/orchestrator';
import { SIGNATURE_LEGAL_DISCLAIMERS, type SignatureLevel } from '@/lib/signature/types';
import { requireModuleEnabled } from '@/lib/tenant/entitlements';

const UuidSchema = z.string().uuid('ID de solicitação inválido.');
const FINAL_STATUSES = new Set(['signed_completed', 'declined', 'cancelled', 'expired', 'integrity_invalid']);

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const parsedId = UuidSchema.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'ID de solicitação inválido.' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Autenticação necessária para visualizar esta solicitação de assinatura.' },
        { status: 401 }
      );
    }

    const { data: requestRow, error: reqErr } = await supabase
      .from('signature_requests')
      .select(
        'id, organization_id, document_id, document_version_id, policy_id, document_hash, signing_mode, status, requested_by, expires_at, completed_at, created_at'
      )
      .eq('id', parsedId.data)
      .maybeSingle();

    if (reqErr || !requestRow) {
      return NextResponse.json(
        { error: 'Solicitação de assinatura não encontrada ou sem permissão.' },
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
      return NextResponse.json({ error: 'Acesso negado a este gabinete.' }, { status: 403 });
    }

    const modCheck = await requireModuleEnabled(requestRow.organization_id, 'legislative');
    if (!modCheck.ok) {
      return NextResponse.json({ error: modCheck.error }, { status: modCheck.status });
    }

    // Marca expiração automaticamente se prazo venceu e solicitação ainda está aberta
    let currentStatus = requestRow.status;
    if (
      requestRow.expires_at &&
      !FINAL_STATUSES.has(currentStatus) &&
      new Date(requestRow.expires_at).getTime() <= Date.now()
    ) {
      await supabase
        .from('signature_requests')
        .update({ status: 'expired' })
        .eq('id', requestRow.id)
        .eq('organization_id', requestRow.organization_id);
      currentStatus = 'expired';
    }

    const [
      { data: docItem },
      { data: docVersion },
      { data: policyRow },
      { data: participants },
      { data: auditEvents },
      { data: artifacts },
    ] = await Promise.all([
      supabase
        .from('legislative_items')
        .select('id, type, number, year, title, summary, authorship, status')
        .eq('id', requestRow.document_id)
        .eq('organization_id', requestRow.organization_id)
        .maybeSingle(),
      requestRow.document_version_id
        ? supabase
            .from('document_versions')
            .select('id, version_number, content, created_at')
            .eq('id', requestRow.document_version_id)
            .eq('organization_id', requestRow.organization_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      requestRow.policy_id
        ? supabase
            .from('signature_policies')
            .select('id, policy_name, required_level, required_authentication, legal_basis_reference')
            .eq('id', requestRow.policy_id)
            .eq('organization_id', requestRow.organization_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from('signature_participants')
        .select(
          'id, user_id, signer_role, sequence_order, status, invited_at, viewed_at, signed_at, declined_at, decline_reason'
        )
        .eq('signature_request_id', requestRow.id)
        .order('sequence_order', { ascending: true }),
      supabase
        .from('signature_audit_events')
        .select('id, event_type, timestamp, metadata_minimized, previous_event_hash, event_hash')
        .eq('signature_request_id', requestRow.id)
        .eq('organization_id', requestRow.organization_id)
        .order('timestamp', { ascending: true }),
      supabase
        .from('signature_artifacts')
        .select('id, signed_file_id, signed_file_hash, format, signature_validation_status, generated_at')
        .eq('signature_request_id', requestRow.id)
        .order('generated_at', { ascending: false })
        .limit(1),
    ]);

    const frozenContent = docVersion?.content ?? docItem?.summary ?? '';
    const recomputedHash = docVersion?.content ? computeDocumentHash(docVersion.content) : requestRow.document_hash;
    const integrityValid = Boolean(docVersion?.content) && recomputedHash === requestRow.document_hash;

    const participantList = participants ?? [];
    const userParticipant =
      participantList.find(
        (p) => p.user_id === user.id && p.status !== 'signed' && p.status !== 'declined'
      ) ||
      participantList.find((p) => p.user_id === user.id) ||
      null;

    // Marca primeira visualização pelo signatário autenticado
    if (userParticipant && (userParticipant.status === 'invited' || userParticipant.status === 'pending')) {
      const nowIso = new Date().toISOString();
      await supabase
        .from('signature_participants')
        .update({ status: 'viewed', viewed_at: nowIso })
        .eq('id', userParticipant.id);
      userParticipant.status = 'viewed';
      userParticipant.viewed_at = nowIso;
    }

    const isOpenStatus = currentStatus === 'ready_to_sign' || currentStatus === 'signed_partially';
    const hasPendingTurn =
      userParticipant &&
      userParticipant.status !== 'signed' &&
      userParticipant.status !== 'declined' &&
      (requestRow.signing_mode !== 'sequential' ||
        !participantList.some(
          (other) => other.sequence_order < userParticipant.sequence_order && other.status !== 'signed'
        ));

    const requiredLevel = (policyRow?.required_level || 'advanced_native') as SignatureLevel;

    const firstArtifact = artifacts?.[0] ?? null;
    let artifactSignedUrl: string | null = null;
    if (firstArtifact?.signed_file_id && String(firstArtifact.signed_file_id).startsWith('signed-artifacts/')) {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (url && key) {
        const storagePath = String(firstArtifact.signed_file_id).slice('signed-artifacts/'.length);
        const adminClient = createAdminSupabase(url, key);
        const { data: signed } = await adminClient.storage
          .from('signed-artifacts')
          .createSignedUrl(storagePath, 900);
        artifactSignedUrl = signed?.signedUrl ?? null;
      }
    }

    return NextResponse.json({
      request: {
        ...requestRow,
        status: currentStatus,
      },
      document: docItem
        ? {
            ...docItem,
            versionNumber: docVersion?.version_number ?? null,
            frozenContent,
          }
        : null,
      policy: {
        id: policyRow?.id ?? null,
        policyName: policyRow?.policy_name ?? 'Política Padrão do Gabinete',
        requiredLevel,
        requiredAuthentication: policyRow?.required_authentication ?? 'session_reauth',
        legalBasisReference: policyRow?.legal_basis_reference ?? 'Lei nº 14.063/2020',
        legalDisclaimer: SIGNATURE_LEGAL_DISCLAIMERS[requiredLevel],
      },
      integrityValid,
      recomputedHash,
      participants: participantList,
      currentUserParticipant: userParticipant,
      canSign: Boolean(isOpenStatus && integrityValid && hasPendingTurn),
      artifact: firstArtifact,
      artifactSignedUrl,
      auditEvents: auditEvents ?? [],
    });
  } catch {
    return NextResponse.json(
      { error: 'Falha ao carregar detalhes da solicitação de assinatura.' },
      { status: 500 }
    );
  }
}
