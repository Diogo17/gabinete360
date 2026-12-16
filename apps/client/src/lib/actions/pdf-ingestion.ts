"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import { upsertLegislativeItem, type DbLegislativeType } from "./cabinet-management";
import { getDocumentMatrixSpec, isSimilarChecklistLabel } from "../legislative/document-matrix";
import type { DocumentIngestionPayload, LegislativeStatus } from "@gabinete360/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function commitPdfIngestionAction(
  organizationId: string,
  ingestionId: string,
  input: {
    type: DbLegislativeType;
    number: string;
    year: number;
    title: string;
    summary: string;
    content: string;
    authorship?: string;
    status?: LegislativeStatus;
    isPublic?: boolean;
    isFeatured?: boolean;
    protocolNumber?: string;
    dispatchNotes?: string;
    extraChecklists?: Array<{
      label: string;
      legalBasis?: string;
      isRequired?: boolean;
      isSatisfied?: boolean;
    }>;
  }
): Promise<{
  success: boolean;
  error?: string;
  legislativeItemId?: string;
  protocolCreated?: boolean;
}> {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(ingestionId)) {
    return { success: false, error: "Identificadores inválidos." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Usuário não autenticado." };
  }

  const { data: ingestion, error: ingErr } = await supabase
    .from("document_ingestions")
    .select("*")
    .eq("id", ingestionId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (ingErr || !ingestion) {
    return { success: false, error: "Registro de ingestão de PDF não localizado." };
  }

  const spec = getDocumentMatrixSpec(input.type);
  const saveRes = await upsertLegislativeItem(organizationId, {
    id: ingestion.legislative_item_id || undefined,
    type: input.type,
    document_family: spec.family,
    quorum_rule: spec.quorum,
    turns_required: spec.turns,
    source_pdf_bucket: ingestion.storage_bucket,
    source_pdf_path: ingestion.storage_path,
    source_pdf_hash: ingestion.file_sha256,
    ai_summary: ingestion.ai_summary,
    number: input.number.trim(),
    year: input.year,
    title: input.title.trim(),
    summary: input.summary.trim() || input.title.trim(),
    content: input.content,
    authorship: input.authorship?.trim() || null,
    status: input.status || "protocol_submitted",
    protocol_number: input.protocolNumber?.trim() || null,
    protocol_date: new Date().toISOString().slice(0, 10),
    is_public: Boolean(input.isPublic),
    is_featured: Boolean(input.isFeatured),
  });

  if (!saveRes.success || !saveRes.data?.id) {
    return { success: false, error: saveRes.error || "Não foi possível gravar a propositura no sistema." };
  }

  const itemId = saveRes.data.id as string;

  // Atualiza satisfação dos checklists padrão da matriz se marcados na conferência
  // e grava apenas eventuais checklists extras realmente distintos
  if (input.extraChecklists && input.extraChecklists.length > 0) {
    for (const def of spec.defaultChecklists) {
      const matched = input.extraChecklists.find((chk) =>
        isSimilarChecklistLabel(def.label, chk.label)
      );
      if (matched?.isSatisfied) {
        await supabase
          .from("document_checklists")
          .update({
            is_satisfied: true,
            verified_by: user.id,
            verified_at: new Date().toISOString(),
          })
          .eq("organization_id", organizationId)
          .eq("legislative_item_id", itemId)
          .eq("item_key", def.itemKey);
      }
    }

    const trulyExtra = input.extraChecklists.filter(
      (chk) => !spec.defaultChecklists.some((def) => isSimilarChecklistLabel(def.label, chk.label))
    );

    if (trulyExtra.length > 0) {
      await supabase.from("document_checklists").upsert(
        trulyExtra.map((chk, idx) => ({
          organization_id: organizationId,
          legislative_item_id: itemId,
          item_key: `pdf_ai_${idx + 1}`,
          label: chk.label.slice(0, 240),
          legal_basis: chk.legalBasis || spec.legalBasis,
          is_required: Boolean(chk.isRequired),
          is_satisfied: Boolean(chk.isSatisfied),
          verified_by: chk.isSatisfied ? user.id : null,
          verified_at: chk.isSatisfied ? new Date().toISOString() : null,
        })),
        { onConflict: "legislative_item_id,item_key" }
      );
    }
  }

  // Vincula o PDF original ao checklist caso exista um item de texto integral ou despacho
  const { data: workspaceRow } = await supabase
    .from("workspaces")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  let protocolCreated = false;
  if (input.protocolNumber && input.protocolNumber.trim().length > 0 && workspaceRow?.id) {
    const cleanProt = input.protocolNumber.trim();
    const { data: protExisting } = await supabase
      .from("document_protocols")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("document_id", itemId)
      .limit(1)
      .maybeSingle();

    if (!protExisting?.id) {
      const { error: protErr } = await supabase.from("document_protocols").insert({
        organization_id: organizationId,
        document_id: itemId,
        protocol_number: cleanProt,
        channel: "pdf_ingest",
        submitted_at: new Date().toISOString(),
        receipt_file_id: `${ingestion.storage_bucket}/${ingestion.storage_path}`,
        receipt_hash: ingestion.file_sha256,
        status: "submitted",
        deadline_type: "regimental",
        notes: input.dispatchNotes?.trim() || "Gerado automaticamente via ingestão estruturada de PDF.",
      });
      if (!protErr) protocolCreated = true;
    }
  }

  // Atualiza document_ingestions como committed
  const updatedPayload: DocumentIngestionPayload = {
    ...(ingestion.extracted_payload || {}),
    number: input.number.trim(),
    year: input.year,
    title: input.title.trim(),
    ementa: input.summary.trim(),
    suggested_dispatch: input.dispatchNotes?.trim() || ingestion.extracted_payload?.suggested_dispatch,
  };

  await supabase
    .from("document_ingestions")
    .update({
      status: "committed",
      legislative_item_id: itemId,
      detected_type: input.type,
      detected_family: spec.family,
      extracted_payload: updatedPayload,
      committed_at: new Date().toISOString(),
    })
    .eq("id", ingestionId)
    .eq("organization_id", organizationId);

  revalidatePath("/legislativo");
  revalidatePath("/legislativo/importar-pdf");
  revalidatePath("/legislativo/protocolos");
  return {
    success: true,
    legislativeItemId: itemId,
    protocolCreated,
  };
}

export async function deletePdfIngestionAction(
  organizationId: string,
  ingestionId: string
): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(ingestionId)) {
    return { success: false, error: "Identificadores inválidos." };
  }
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("document_ingestions")
    .select("id, storage_bucket, storage_path")
    .eq("id", ingestionId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!row) return { success: false, error: "Registro não encontrado." };

  const { error } = await supabase
    .from("document_ingestions")
    .delete()
    .eq("id", ingestionId)
    .eq("organization_id", organizationId);

  if (error) return { success: false, error: error.message };

  if (row.storage_bucket && row.storage_path) {
    await supabase.storage.from(row.storage_bucket).remove([row.storage_path]);
  }

  revalidatePath("/legislativo/importar-pdf");
  return { success: true };
}
