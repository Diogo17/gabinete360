"use server";

import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import { normAmendmentSchema, normArticleCreateSchema } from "../validation/schemas";
import { requireModuleEnabled } from "../tenant/entitlements";
import { recordLegislativeHistory, resolveChamberOrgId } from "../legislative/history";
import {
  buildChamberPresets,
  resolveChamberNormScope,
  type TenantNormPreset,
} from "../legislative/tenant-norms";
import { parseStructuredNormText } from "../legislative/norm-pdf-parser";
import type {
  NormChangeKind,
  NormCode,
  NormDocument,
  NormNode,
  NormNodeStatus,
  NormNodeType,
  NormNodeVersion,
} from "@gabinete360/types";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDatePtBr(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export async function listNormDocumentsAction(organizationId?: string): Promise<{
  success: boolean;
  error?: string;
  documents?: NormDocument[];
  archivedDocuments?: NormDocument[];
  canManageNorms?: boolean;
  targetOrgId?: string | null;
  chamberName?: string;
  municipality?: string;
  jurisdictionKey?: string;
  presets?: TenantNormPreset[];
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Não autenticado." };

  const scope = await resolveChamberNormScope(supabase, organizationId);
  if (!scope.targetOrgId) {
    return {
      success: true,
      documents: [],
      archivedDocuments: [],
      canManageNorms: false,
      targetOrgId: null,
      chamberName: scope.chamberName,
      municipality: scope.municipality,
      jurisdictionKey: scope.jurisdictionKey,
      presets: [],
    };
  }

  const [{ data, error }, { data: canWrite }] = await Promise.all([
    supabase
      .from("norm_documents")
      .select("*")
      .eq("organization_id", scope.targetOrgId)
      .order("norm_code", { ascending: true })
      .order("norm_year", { ascending: true }),
    supabase.rpc("can_write_norm_document", {
      p_org_id: scope.targetOrgId,
    }),
  ]);

  if (error) return { success: false, error: error.message };
  const allDocs = (data ?? []) as NormDocument[];
  const docs = allDocs.filter((d) => d.is_active);
  const archivedDocuments = canWrite ? allDocs.filter((d) => !d.is_active) : [];
  return {
    success: true,
    documents: docs,
    archivedDocuments,
    canManageNorms: Boolean(canWrite),
    targetOrgId: scope.targetOrgId,
    chamberName: scope.chamberName,
    municipality: scope.municipality,
    jurisdictionKey: scope.jurisdictionKey,
    presets: buildChamberPresets(docs),
  };
}

export async function getNormTreeAction(normDocumentId: string): Promise<{
  success: boolean;
  error?: string;
  document?: NormDocument;
  nodes?: NormNode[];
  recentChanges?: Array<{
    version_id: string;
    norm_node_id: string;
    code_label: string;
    path_breadcrumb: string;
    change_kind: NormChangeKind;
    amending_norm_title: string;
    effective_date: string;
    change_summary: string;
    sort_order: number;
  }>;
}> {
  if (!UUID_REGEX.test(normDocumentId)) {
    return { success: false, error: "Norma inválida." };
  }

  const supabase = await createClient();
  const { data: doc, error: docErr } = await supabase
    .from("norm_documents")
    .select("*")
    .eq("id", normDocumentId)
    .maybeSingle();

  if (docErr || !doc) {
    return { success: false, error: docErr?.message || "Documento normativo não encontrado." };
  }

  const { data: nodeRows, error: nErr } = await supabase
    .from("norm_nodes")
    .select("*")
    .eq("norm_document_id", normDocumentId)
    .order("sort_order", { ascending: true });

  if (nErr) return { success: false, error: nErr.message };

  const nodeIds = (nodeRows ?? []).map((n) => n.id);
  const versionsByNode = new Map<string, NormNodeVersion[]>();

  if (nodeIds.length > 0) {
    // Busca versões em lotes seguros para não estourar URL query string
    const chunkSize = 200;
    for (let i = 0; i < nodeIds.length; i += chunkSize) {
      const slice = nodeIds.slice(i, i + chunkSize);
      const { data: verRows } = await supabase
        .from("norm_node_versions")
        .select("*")
        .in("norm_node_id", slice)
        .order("version_order", { ascending: true });

      for (const v of (verRows ?? []) as NormNodeVersion[]) {
        const arr = versionsByNode.get(v.norm_node_id) ?? [];
        arr.push(v);
        versionsByNode.set(v.norm_node_id, arr);
      }
    }
  }

  const nodes = ((nodeRows ?? []) as NormNode[]).map((n) => ({
    ...n,
    versions: versionsByNode.get(n.id) ?? [],
  }));

  const recentChanges: Array<{
    version_id: string;
    norm_node_id: string;
    code_label: string;
    path_breadcrumb: string;
    change_kind: NormChangeKind;
    amending_norm_title: string;
    effective_date: string;
    change_summary: string;
    created_by: string | null;
    sort_order: number;
  }> = [];

  for (const n of nodes) {
    for (const v of n.versions ?? []) {
      if (v.change_kind !== "original" || (n.versions?.length ?? 0) > 1) {
        recentChanges.push({
          version_id: v.id,
          norm_node_id: n.id,
          code_label: n.code_label,
          path_breadcrumb: n.path_breadcrumb,
          change_kind: v.change_kind,
          amending_norm_title: v.amending_norm_title,
          effective_date: v.effective_date,
          change_summary: v.change_summary,
          created_by: v.created_by ?? null,
          sort_order: n.sort_order,
        });
      }
    }
  }

  recentChanges.sort((a, b) => b.effective_date.localeCompare(a.effective_date));

  return {
    success: true,
    document: doc as NormDocument,
    nodes,
    recentChanges,
  };
}

export async function registerNormNodeAmendmentAction(input: {
  normNodeId: string;
  changeKind: Exclude<NormChangeKind, "original">;
  amendingNormTitle: string;
  effectiveDate: string;
  changeSummary: string;
  newText?: string;
  sourceLegislativeItemId?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  const parsed = normAmendmentSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Dados de alteração normativa inválidos.",
    };
  }
  const amendingNorm = parsed.data.amendingNormTitle;
  const effectiveDate = parsed.data.effectiveDate;
  const summary = parsed.data.changeSummary;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: node, error: nodeErr } = await supabase
    .from("norm_nodes")
    .select("*")
    .eq("id", input.normNodeId)
    .maybeSingle();

  if (nodeErr || !node) {
    return { success: false, error: "Artigo/dispositivo não localizado." };
  }

  const { data: doc } = await supabase
    .from("norm_documents")
    .select("id, organization_id")
    .eq("id", node.norm_document_id)
    .maybeSingle();

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (doc?.organization_id as string | null) ?? null,
  });
  if (!canWrite) {
    return {
      success: false,
      error: "Apenas a Presidência, Secretaria Legislativa ou Procuradoria pode consolidar alterações nas normas.",
    };
  }
  if (doc?.organization_id) {
    const modCheck = await requireModuleEnabled(doc.organization_id as string, "legislative");
    if (!modCheck.ok) return { success: false, error: modCheck.error };
  }

  const { data: existingVers } = await supabase
    .from("norm_node_versions")
    .select("version_order")
    .eq("norm_node_id", node.id)
    .order("version_order", { ascending: false })
    .limit(1);

  const nextOrder = Number(existingVers?.[0]?.version_order || 0) + 1;
  const oldClean = String(node.clean_text || "").trim();
  const oldMarkup = String(node.consolidated_markup || oldClean).trim();
  const dateBr = formatDatePtBr(effectiveDate);

  let nextStatus: NormNodeStatus = "alterado";
  let nextCleanText = (input.newText ?? "").trim();
  let nextConsolidatedMarkup = "";

  // Envolve cada linha não riscada anterior em <del>...</del> para preservar histórico visual estilo Planalto/SAPL
  const wrapAsStruck = (text: string) =>
    text
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return "";
        if (trimmed.includes("<del>")) return trimmed;
        return `<del>${trimmed}</del>`;
      })
      .filter(Boolean)
      .join("\n");

  if (input.changeKind === "revogacao") {
    nextStatus = "revogado";
    nextCleanText = `${node.code_label} (Revogado pela ${amendingNorm}, de ${dateBr}).`;
    nextConsolidatedMarkup = `${wrapAsStruck(oldMarkup)}\n${node.code_label} (Revogado pela ${amendingNorm}, de ${dateBr} — ${summary})`;
  } else if (input.changeKind === "suspensao_adi") {
    nextStatus = "suspenso_adi";
    nextCleanText = nextCleanText || oldClean;
    nextConsolidatedMarkup = `${oldMarkup}\n(Eficácia suspensa pela ${amendingNorm}, em ${dateBr} — ${summary})`;
  } else {
    if (nextCleanText.length < 4) {
      return { success: false, error: "Informe o novo texto atualizado do dispositivo." };
    }
    nextStatus = input.changeKind === "inclusao" ? "incluido" : "alterado";
    const attribution = `(${
      input.changeKind === "inclusao" ? "Incluído" : "Redação dada"
    } pela ${amendingNorm}, de ${dateBr} — O que mudou: ${summary})`;
    if (input.changeKind === "inclusao" && !oldClean) {
      nextConsolidatedMarkup = `${nextCleanText} ${attribution}`;
    } else {
      nextConsolidatedMarkup = `${wrapAsStruck(oldMarkup)}\n${nextCleanText} ${attribution}`;
    }
  }

  const admin = getAdminSupabase();
  if (admin) {
    const { error: txErr } = await admin.rpc("apply_norm_node_amendment_tx", {
      p_node_id: node.id,
      p_next_order: nextOrder,
      p_clean_text: nextCleanText,
      p_change_kind: input.changeKind,
      p_amending_norm_title: amendingNorm,
      p_amending_article_ref: node.code_label,
      p_effective_date: effectiveDate,
      p_change_summary: summary,
      p_source_legislative_item_id: input.sourceLegislativeItemId || null,
      p_next_status: nextStatus,
      p_consolidated_markup: nextConsolidatedMarkup,
      p_last_consolidated_label: `${amendingNorm} (${dateBr})`,
      p_actor_user_id: user.id,
    });
    if (txErr) return { success: false, error: txErr.message };

    if (doc?.organization_id) {
      const chamberId = await resolveChamberOrgId(admin, doc.organization_id as string);
      await recordLegislativeHistory(admin, {
        chamberOrganizationId: chamberId,
        organizationId: doc.organization_id as string,
        entityType: "norm_node",
        entityId: String(node.id),
        entityLabel: `${node.code_label}`,
        action: "consolidated",
        summary: `Alteração consolidada em ${node.code_label}: ${amendingNorm}`,
        afterSnapshot: { change_kind: input.changeKind, effective_date: effectiveDate, status: nextStatus },
        actorUserId: user.id,
      });
    }
  } else {
    const { error: verErr } = await supabase.from("norm_node_versions").insert({
      norm_node_id: node.id,
      version_order: nextOrder,
      text_content: nextCleanText,
      change_kind: input.changeKind,
      amending_norm_title: amendingNorm,
      amending_article_ref: node.code_label,
      effective_date: effectiveDate,
      change_summary: summary,
      source_legislative_item_id: input.sourceLegislativeItemId || null,
      created_by: user.id,
    });
    if (verErr) return { success: false, error: verErr.message };

    const { error: updNodeErr } = await supabase
      .from("norm_nodes")
      .update({
        status: nextStatus,
        consolidated_markup: nextConsolidatedMarkup,
        clean_text: nextCleanText,
        last_change_date: effectiveDate,
        last_change_norm: amendingNorm,
        last_change_summary: summary,
      })
      .eq("id", node.id);
    if (updNodeErr) return { success: false, error: updNodeErr.message };

    if (doc?.id) {
      await supabase
        .from("norm_documents")
        .update({
          last_consolidated_label: `${amendingNorm} (${dateBr})`,
          last_consolidated_at: effectiveDate,
        })
        .eq("id", doc.id);
    }
  }

  revalidatePath("/normas");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function createNormArticleNodeAction(input: {
  normDocumentId: string;
  parentId?: string | null;
  codeLabel: string;
  heading?: string;
  textContent: string;
  amendingNormTitle: string;
  effectiveDate: string;
  changeSummary: string;
}): Promise<{ success: boolean; error?: string; nodeId?: string }> {
  const parsed = normArticleCreateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Preencha código do artigo, texto e norma criadora.",
    };
  }
  const codeLabel = parsed.data.codeLabel;
  const textContent = parsed.data.textContent;
  const amendingNormTitle = parsed.data.amendingNormTitle;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: docRow } = await supabase
    .from("norm_documents")
    .select("organization_id")
    .eq("id", input.normDocumentId)
    .maybeSingle();

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (docRow?.organization_id as string | null) ?? null,
  });
  if (!canWrite) {
    return {
      success: false,
      error: "Apenas a Presidência, Secretaria Legislativa ou Procuradoria pode incluir dispositivos normativos.",
    };
  }
  if (docRow?.organization_id) {
    const modCheck = await requireModuleEnabled(docRow.organization_id as string, "legislative");
    if (!modCheck.ok) return { success: false, error: modCheck.error };
  }

  const { data: lastNode } = await supabase
    .from("norm_nodes")
    .select("sort_order")
    .eq("norm_document_id", input.normDocumentId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  let breadcrumb = codeLabel;
  if (input.parentId && UUID_REGEX.test(input.parentId)) {
    const { data: parentRow } = await supabase
      .from("norm_nodes")
      .select("path_breadcrumb")
      .eq("id", input.parentId)
      .maybeSingle();
    if (parentRow?.path_breadcrumb) {
      breadcrumb = `${parentRow.path_breadcrumb} > ${codeLabel}`;
    }
  }

  const dateBr = formatDatePtBr(input.effectiveDate);
  const fullText = textContent.startsWith(codeLabel) ? textContent : `${codeLabel}. ${textContent}`;
  const markup = `${fullText} (Incluído pela ${amendingNormTitle}, de ${dateBr} — ${input.changeSummary.trim()})`;

  const { data: created, error } = await supabase
    .from("norm_nodes")
    .insert({
      norm_document_id: input.normDocumentId,
      parent_id: input.parentId && UUID_REGEX.test(input.parentId) ? input.parentId : null,
      node_type: "artigo",
      code_label: codeLabel,
      heading: input.heading?.trim() || fullText.slice(0, 120),
      sort_order: Number(lastNode?.sort_order || 0) + 1,
      path_breadcrumb: breadcrumb,
      status: "incluido",
      consolidated_markup: markup,
      clean_text: fullText,
      last_change_date: input.effectiveDate,
      last_change_norm: amendingNormTitle,
      last_change_summary: input.changeSummary.trim(),
    })
    .select("id")
    .single();

  if (error || !created) {
    return { success: false, error: error?.message || "Erro ao incluir novo dispositivo." };
  }

  await supabase.from("norm_node_versions").insert({
    norm_node_id: created.id,
    version_order: 1,
    text_content: fullText,
    change_kind: "inclusao",
    amending_norm_title: amendingNormTitle,
    amending_article_ref: codeLabel,
    effective_date: input.effectiveDate,
    change_summary: input.changeSummary.trim(),
    created_by: user.id,
  });

  await supabase
    .from("norm_documents")
    .update({
      last_consolidated_label: `${amendingNormTitle} (${dateBr})`,
      last_consolidated_at: input.effectiveDate,
    })
    .eq("id", input.normDocumentId);

  revalidatePath("/normas");
  return { success: true, nodeId: created.id };
}

export async function createNormDocumentManualAction(input: {
  organizationId: string;
  normCode: NormCode;
  normNumber: string;
  normYear: number;
  title: string;
  subtitle?: string | null;
  publicationDate?: string | null;
  rawText: string;
}): Promise<{ success: boolean; error?: string; documentId?: string; nodesCount?: number }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const scope = await resolveChamberNormScope(supabase, input.organizationId);
  if (!scope.targetOrgId) {
    return { success: false, error: "Organização ou Câmara Municipal não localizada." };
  }

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: scope.targetOrgId,
  });
  if (!canWrite) {
    return {
      success: false,
      error: "Apenas a Presidência, Secretaria Legislativa ou Procuradoria pode cadastrar normas da Casa.",
    };
  }

  const modCheck = await requireModuleEnabled(scope.targetOrgId, "legislative");
  if (!modCheck.ok) return { success: false, error: modCheck.error };

  const title = (input.title || "").trim();
  const normNumber = (input.normNumber || "").trim() || "1";
  const normYear = Number(input.normYear || new Date().getFullYear());
  const rawText = (input.rawText || "").trim();

  if (title.length < 3 || normYear < 1900 || rawText.length < 20) {
    return {
      success: false,
      error: "Informe título válido, ano (>= 1900) e o texto estruturado da norma (mín. 20 caracteres).",
    };
  }

  const drafts = parseStructuredNormText(rawText, title);
  const pubDate =
    input.publicationDate && /^\d{4}-\d{2}-\d{2}$/.test(input.publicationDate)
      ? input.publicationDate
      : `${normYear}-01-01`;

  const { data: doc, error: docErr } = await supabase
    .from("norm_documents")
    .insert({
      organization_id: scope.targetOrgId,
      jurisdiction_key: scope.jurisdictionKey,
      norm_code: input.normCode,
      norm_number: normNumber,
      norm_year: normYear,
      title,
      subtitle: input.subtitle?.trim() || `${scope.chamberName} (${scope.municipality}/${scope.state})`,
      publication_date: pubDate,
      last_consolidated_label: `Texto Base Importado (${formatDatePtBr(pubDate)})`,
      last_consolidated_at: pubDate,
      is_active: true,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (docErr || !doc) {
    return {
      success: false,
      error:
        docErr?.code === "23505"
          ? `Já existe uma norma ${input.normCode} nº ${normNumber}/${normYear} ativa nesta Câmara.`
          : docErr?.message || "Erro ao cadastrar norma.",
    };
  }

  const insertedIds: string[] = [];
  for (const d of drafts) {
    const parentId = d.parentIndex !== null ? insertedIds[d.parentIndex] ?? null : null;
    const { data: nodeRow, error: nodeErr } = await supabase
      .from("norm_nodes")
      .insert({
        norm_document_id: doc.id,
        parent_id: parentId,
        node_type: d.node_type,
        code_label: d.code_label,
        heading: d.heading,
        sort_order: d.sort_order,
        path_breadcrumb: d.path_breadcrumb,
        status: "vigente",
        consolidated_markup: d.clean_text,
        clean_text: d.clean_text,
      })
      .select("id")
      .single();

    if (nodeErr || !nodeRow) {
      return { success: false, error: nodeErr?.message || "Erro ao inserir dispositivos da norma." };
    }
    insertedIds.push(nodeRow.id as string);
  }

  // Insere versões iniciais em lotes para os artigos importados
  const articleVersionRows = drafts
    .map((d, idx) => ({ d, id: insertedIds[idx] }))
    .filter((x): x is { d: (typeof drafts)[number]; id: string } => Boolean(x.id) && x.d.node_type === "artigo")
    .map((x) => ({
      norm_node_id: x.id,
      version_order: 1,
      text_content: x.d.clean_text,
      change_kind: "original" as const,
      amending_norm_title: title,
      amending_article_ref: x.d.code_label,
      effective_date: pubDate,
      change_summary: "Redação original importada pela Câmara",
      created_by: user.id,
    }));

  if (articleVersionRows.length > 0) {
    for (let i = 0; i < articleVersionRows.length; i += 100) {
      await supabase.from("norm_node_versions").insert(articleVersionRows.slice(i, i + 100));
    }
  }

  revalidatePath("/normas");
  return { success: true, documentId: doc.id as string, nodesCount: insertedIds.length };
}

export async function archiveNormDocumentAction(
  normDocumentId: string
): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(normDocumentId)) {
    return { success: false, error: "Norma inválida." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: doc } = await supabase
    .from("norm_documents")
    .select("id, organization_id")
    .eq("id", normDocumentId)
    .maybeSingle();

  if (!doc) return { success: false, error: "Norma não encontrada." };

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (doc.organization_id as string | null) ?? null,
  });
  if (!canWrite) {
    return {
      success: false,
      error: "Apenas a Presidência, Secretaria Legislativa ou Procuradoria pode arquivar normas.",
    };
  }

  if (doc.organization_id) {
    const modCheck = await requireModuleEnabled(doc.organization_id as string, "legislative");
    if (!modCheck.ok) return { success: false, error: modCheck.error };
  }

  const { error } = await supabase
    .from("norm_documents")
    .update({ is_active: false })
    .eq("id", normDocumentId);

  if (error) return { success: false, error: error.message };

  const admin = getAdminSupabase();
  if (admin && doc.organization_id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: doc.organization_id as string,
      organizationId: doc.organization_id as string,
      entityType: "norm_document",
      entityId: normDocumentId,
      action: "soft_deleted",
      summary: "Documento normativo arquivado (disponível para restauração).",
      actorUserId: user.id,
    });
  }

  revalidatePath("/normas");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function restoreNormDocumentAction(
  normDocumentId: string
): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(normDocumentId)) return { success: false, error: "Norma inválida." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: doc } = await supabase
    .from("norm_documents")
    .select("id, organization_id, title")
    .eq("id", normDocumentId)
    .maybeSingle();
  if (!doc) return { success: false, error: "Norma não encontrada." };

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (doc.organization_id as string | null) ?? null,
  });
  if (!canWrite) return { success: false, error: "Permissão insuficiente para restaurar norma." };

  const { error } = await supabase
    .from("norm_documents")
    .update({ is_active: true })
    .eq("id", normDocumentId);
  if (error) return { success: false, error: error.message };

  const admin = getAdminSupabase();
  if (admin && doc.organization_id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: doc.organization_id as string,
      organizationId: doc.organization_id as string,
      entityType: "norm_document",
      entityId: normDocumentId,
      entityLabel: String(doc.title || normDocumentId),
      action: "restored",
      summary: `Norma restaurada para vigência: ${doc.title}`,
      actorUserId: user.id,
    });
  }

  revalidatePath("/normas");
  revalidatePath("/legislativo/historico");
  return { success: true };
}

export async function updateNormDocumentMetadataAction(
  normDocumentId: string,
  input: {
    normCode?: NormCode;
    normNumber?: string;
    normYear?: number;
    title: string;
    subtitle?: string | null;
    publicationDate?: string | null;
  }
): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(normDocumentId)) return { success: false, error: "Norma inválida." };
  if (!input.title || input.title.trim().length < 3) {
    return { success: false, error: "Informe o título oficial da norma (mín. 3 caracteres)." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Usuário não autenticado." };

  const { data: doc } = await supabase
    .from("norm_documents")
    .select("*")
    .eq("id", normDocumentId)
    .maybeSingle();
  if (!doc) return { success: false, error: "Norma não encontrada." };

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (doc.organization_id as string | null) ?? null,
  });
  if (!canWrite) return { success: false, error: "Permissão insuficiente para editar esta norma." };

  const patch: Record<string, unknown> = {
    title: input.title.trim(),
    subtitle: input.subtitle?.trim() || null,
  };
  if (input.normCode) patch.norm_code = input.normCode;
  if (input.normNumber?.trim()) patch.norm_number = input.normNumber.trim();
  if (input.normYear && Number.isInteger(input.normYear)) patch.norm_year = input.normYear;
  if (input.publicationDate !== undefined) patch.publication_date = input.publicationDate || null;

  const { error } = await supabase.from("norm_documents").update(patch).eq("id", normDocumentId);
  if (error) return { success: false, error: error.message };

  const admin = getAdminSupabase();
  if (admin && doc.organization_id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: doc.organization_id as string,
      organizationId: doc.organization_id as string,
      entityType: "norm_document",
      entityId: normDocumentId,
      entityLabel: String(patch.title),
      action: "updated",
      summary: `Metadados da norma atualizados: ${patch.title}`,
      beforeSnapshot: { title: doc.title, subtitle: doc.subtitle, norm_number: doc.norm_number },
      afterSnapshot: patch,
      actorUserId: user.id,
    });
  }

  revalidatePath("/normas");
  return { success: true };
}

export async function getNormSourcePdfUrlAction(
  normDocumentId: string
): Promise<{ success: boolean; signedUrl?: string; error?: string }> {
  if (!UUID_REGEX.test(normDocumentId)) return { success: false, error: "Norma inválida." };
  const supabase = await createClient();
  const { data: doc } = await supabase
    .from("norm_documents")
    .select("source_pdf_bucket, source_pdf_path")
    .eq("id", normDocumentId)
    .maybeSingle();

  if (!doc?.source_pdf_path || !doc.source_pdf_bucket) {
    return { success: false, error: "PDF fonte não anexado a esta norma." };
  }
  const admin = getAdminSupabase() ?? supabase;
  const { data, error } = await admin.storage
    .from(String(doc.source_pdf_bucket))
    .createSignedUrl(String(doc.source_pdf_path), 900);
  if (error || !data?.signedUrl) return { success: false, error: error?.message || "Erro ao gerar link do PDF." };
  return { success: true, signedUrl: data.signedUrl };
}

export async function upsertNormStructureNodeAction(input: {
  normDocumentId: string;
  nodeId?: string | null;
  parentId?: string | null;
  nodeType: Exclude<NormNodeType, "artigo" | "paragrafo" | "inciso" | "alinea">;
  codeLabel: string;
  heading: string;
  sortOrder?: number;
}): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(input.normDocumentId)) return { success: false, error: "Norma inválida." };
  if (!input.codeLabel.trim() || !input.heading.trim()) {
    return { success: false, error: "Informe código (ex.: TÍTULO II) e título do bloco." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Não autenticado." };

  const { data: docRow } = await supabase
    .from("norm_documents")
    .select("organization_id")
    .eq("id", input.normDocumentId)
    .maybeSingle();
  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (docRow?.organization_id as string | null) ?? null,
  });
  if (!canWrite) return { success: false, error: "Sem permissão para alterar estrutura normativa." };

  const codeLabel = input.codeLabel.trim();
  const heading = input.heading.trim();
  let breadcrumb = `${codeLabel} — ${heading}`;
  if (input.parentId && UUID_REGEX.test(input.parentId)) {
    const { data: pRow } = await supabase
      .from("norm_nodes")
      .select("path_breadcrumb")
      .eq("id", input.parentId)
      .maybeSingle();
    if (pRow?.path_breadcrumb) breadcrumb = `${pRow.path_breadcrumb} > ${codeLabel}`;
  }

  if (input.nodeId && UUID_REGEX.test(input.nodeId)) {
    const { error } = await supabase
      .from("norm_nodes")
      .update({
        node_type: input.nodeType,
        code_label: codeLabel,
        heading,
        path_breadcrumb: breadcrumb,
        consolidated_markup: `${codeLabel} — ${heading}`,
        clean_text: `${codeLabel} — ${heading}`,
        ...(input.sortOrder !== undefined ? { sort_order: input.sortOrder } : {}),
      })
      .eq("id", input.nodeId)
      .eq("norm_document_id", input.normDocumentId);
    if (error) return { success: false, error: error.message };
  } else {
    const { data: lastNode } = await supabase
      .from("norm_nodes")
      .select("sort_order")
      .eq("norm_document_id", input.normDocumentId)
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { error } = await supabase.from("norm_nodes").insert({
      norm_document_id: input.normDocumentId,
      parent_id: input.parentId && UUID_REGEX.test(input.parentId) ? input.parentId : null,
      node_type: input.nodeType,
      code_label: codeLabel,
      heading,
      sort_order: input.sortOrder ?? Number(lastNode?.sort_order || 0) + 1,
      path_breadcrumb: breadcrumb,
      status: "vigente",
      consolidated_markup: `${codeLabel} — ${heading}`,
      clean_text: `${codeLabel} — ${heading}`,
    });
    if (error) return { success: false, error: error.message };
  }

  const admin = getAdminSupabase();
  if (admin && docRow?.organization_id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: docRow.organization_id as string,
      organizationId: docRow.organization_id as string,
      entityType: "norm_node",
      entityId: input.nodeId || input.normDocumentId,
      entityLabel: codeLabel,
      action: input.nodeId ? "updated" : "created",
      summary: `Estrutura normativa ${input.nodeId ? "editada" : "adicionada"}: ${codeLabel} (${heading})`,
      actorUserId: user.id,
    });
  }

  revalidatePath("/normas");
  return { success: true };
}

export async function deleteNormNodeSafeAction(
  normNodeId: string
): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(normNodeId)) return { success: false, error: "Dispositivo inválido." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Não autenticado." };

  const { data: node } = await supabase
    .from("norm_nodes")
    .select("id, norm_document_id, code_label, node_type")
    .eq("id", normNodeId)
    .maybeSingle();
  if (!node) return { success: false, error: "Nó não encontrado." };

  const { data: docRow } = await supabase
    .from("norm_documents")
    .select("organization_id")
    .eq("id", node.norm_document_id)
    .maybeSingle();

  const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
    p_org_id: (docRow?.organization_id as string | null) ?? null,
  });
  if (!canWrite) return { success: false, error: "Sem permissão para excluir nó normativo." };

  const [{ count: childCount }, { count: verCount }] = await Promise.all([
    supabase.from("norm_nodes").select("id", { count: "exact", head: true }).eq("parent_id", normNodeId),
    supabase.from("norm_node_versions").select("id", { count: "exact", head: true }).eq("norm_node_id", normNodeId),
  ]);

  if ((childCount ?? 0) > 0) {
    return { success: false, error: "Este bloco possui dispositivos filhos vinculados. Remova ou mova os filhos primeiro." };
  }
  if ((verCount ?? 0) > 1) {
    return {
      success: false,
      error: "Este artigo já possui histórico de alterações promulgadas. Em vez de excluir, utilize 'Alterar / Revogar' para preservar o histórico riscado.",
    };
  }

  const admin = getAdminSupabase() ?? supabase;
  const { error } = await admin.from("norm_nodes").delete().eq("id", normNodeId);
  if (error) return { success: false, error: error.message };

  if (docRow?.organization_id) {
    await recordLegislativeHistory(admin, {
      chamberOrganizationId: docRow.organization_id as string,
      organizationId: docRow.organization_id as string,
      entityType: "norm_node",
      entityId: normNodeId,
      entityLabel: String(node.code_label),
      action: "hard_deleted",
      summary: `Nó normativo sem histórico removido: ${node.code_label}`,
      actorUserId: user.id,
    });
  }

  revalidatePath("/normas");
  return { success: true };
}
