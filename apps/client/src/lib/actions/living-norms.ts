"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "../supabase/server";
import { normAmendmentSchema, normArticleCreateSchema } from "../validation/schemas";
import { requireModuleEnabled } from "../tenant/entitlements";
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
  NormNodeVersion,
} from "@gabinete360/types";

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
      .eq("is_active", true)
      .order("norm_code", { ascending: true })
      .order("norm_year", { ascending: true }),
    supabase.rpc("can_write_norm_document", {
      p_org_id: scope.targetOrgId,
    }),
  ]);

  if (error) return { success: false, error: error.message };
  const docs = (data ?? []) as NormDocument[];
  return {
    success: true,
    documents: docs,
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

  const { error: verErr } = await supabase.from("norm_node_versions").insert({
    norm_node_id: node.id,
    version_order: nextOrder,
    text_content: input.changeKind === "revogacao" ? nextCleanText : nextCleanText,
    change_kind: input.changeKind,
    amending_norm_title: amendingNorm,
    amending_article_ref: node.code_label,
    effective_date: effectiveDate,
    change_summary: summary,
    source_legislative_item_id: input.sourceLegislativeItemId || null,
    created_by: user.id,
  });

  if (verErr) {
    return { success: false, error: verErr.message };
  }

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

  if (updNodeErr) {
    return { success: false, error: updNodeErr.message };
  }

  if (doc?.id) {
    await supabase
      .from("norm_documents")
      .update({
        last_consolidated_label: `${amendingNorm} (${dateBr})`,
        last_consolidated_at: effectiveDate,
      })
      .eq("id", doc.id);
  }

  revalidatePath("/normas");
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
  revalidatePath("/normas");
  return { success: true };
}
