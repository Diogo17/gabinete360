import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ChamberGovernanceConfig,
  ChamberGovernanceContext,
  NormCode,
  NormDocument,
} from "@gabinete360/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LEGACY_JANUARIA_CHAMBER_ORG_ID = "11111111-1111-4111-8111-111111110002";

export interface TenantNormPreset {
  label: string;
  query: string;
  normCode?: NormCode;
}

export interface TenantNormSearchHit {
  id: string;
  norm_document_id: string;
  node_type: string;
  code_label: string;
  heading: string;
  path_breadcrumb: string;
  status: string;
  clean_text: string;
  consolidated_markup: string;
  last_change_date?: string | null;
  last_change_norm?: string | null;
  last_change_summary?: string | null;
  document?: {
    id: string;
    norm_code: NormCode;
    title: string;
    norm_number: string;
    norm_year: number;
    last_consolidated_label?: string | null;
  } | null;
}

export interface ChamberNormScope {
  requestedOrgId: string | null;
  targetOrgId: string | null;
  chamberName: string;
  municipality: string;
  state: string;
  jurisdictionKey: string;
  isJanuaria: boolean;
  totalSeats: number;
  governanceConfig: ChamberGovernanceConfig | null;
  normDocuments: Pick<
    NormDocument,
    "id" | "organization_id" | "jurisdiction_key" | "norm_code" | "norm_number" | "norm_year" | "title" | "last_consolidated_label"
  >[];
}

function slugifyJurisdiction(city?: string | null, uf?: string | null): string {
  const base = `${city || ""}-${uf || ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "municipio-br";
}

function tokenizeTopics(topicsText: string): string[] {
  return Array.from(
    new Set(
      (topicsText || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 4 && !["para", "como", "sobre", "municipal", "camara", "projeto"].includes(t))
    )
  ).slice(0, 8);
}

/**
 * Resolve o escopo normativo ativo para a organização informada:
 * - Se for gabinete vinculado a uma Câmara, resolve o ID da Câmara (`chamber.id`)
 * - Se for uma Câmara diretamente, usa o próprio ID
 * - Se for gabinete independente sem Câmara vinculada, mantém o próprio `orgId`
 */
export async function resolveChamberNormScope(
  supabase: SupabaseClient,
  preferredOrgId?: string | null
): Promise<ChamberNormScope> {
  let effectivePreferred = preferredOrgId && UUID_REGEX.test(preferredOrgId) ? preferredOrgId : null;

  if (!effectivePreferred) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: firstMembership } = await supabase
        .from("memberships")
        .select("organization_id")
        .eq("user_id", user.id)
        .eq("status", "active")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (firstMembership?.organization_id) {
        effectivePreferred = firstMembership.organization_id as string;
      }
    }
  }

  if (!effectivePreferred) {
    return {
      requestedOrgId: null,
      targetOrgId: null,
      chamberName: "Câmara Municipal",
      municipality: "Município",
      state: "BR",
      jurisdictionKey: "municipio-br",
      isJanuaria: false,
      totalSeats: 9,
      governanceConfig: null,
      normDocuments: [],
    };
  }

  const [{ data: govData }, { data: directOrg }] = await Promise.all([
    supabase.rpc("get_chamber_governance_context", {
      p_org_id: effectivePreferred,
    }),
    supabase
      .from("organizations")
      .select("id, name, kind, parent_chamber_org_id, municipality, state")
      .eq("id", effectivePreferred)
      .maybeSingle(),
  ]);

  const govCtx = govData as ChamberGovernanceContext | null;
  const targetOrgId =
    govCtx?.has_chamber && govCtx.chamber?.id
      ? govCtx.chamber.id
      : directOrg?.kind === "chamber"
        ? (directOrg.id as string)
        : ((directOrg?.parent_chamber_org_id as string | null) ?? effectivePreferred);

  const chamberName = govCtx?.chamber?.name || (directOrg?.name as string) || "Câmara Municipal";
  const municipality =
    govCtx?.chamber?.municipality || (directOrg?.municipality as string) || chamberName.replace(/^Câmara Municipal de\s*/i, "");
  const state = govCtx?.chamber?.state || (directOrg?.state as string) || "MG";
  const governanceConfig = govCtx?.governance_config ?? null;
  const totalSeats = govCtx?.legislature?.total_seats || 9;
  const jurisdictionKey = governanceConfig?.jurisdiction_key || slugifyJurisdiction(municipality, state);
  const isJanuaria =
    targetOrgId === LEGACY_JANUARIA_CHAMBER_ORG_ID || jurisdictionKey.toLowerCase() === "januaria-mg";

  const { data: docRows } = await supabase
    .from("norm_documents")
    .select("id, organization_id, jurisdiction_key, norm_code, norm_number, norm_year, title, last_consolidated_label")
    .eq("organization_id", targetOrgId)
    .eq("is_active", true)
    .order("norm_code", { ascending: true })
    .order("norm_year", { ascending: true });

  return {
    requestedOrgId: effectivePreferred,
    targetOrgId,
    chamberName,
    municipality,
    state,
    jurisdictionKey,
    isJanuaria,
    totalSeats,
    governanceConfig,
    normDocuments: (docRows ?? []) as ChamberNormScope["normDocuments"],
  };
}

/**
 * Pesquisa dispositivos normativos (LOM, RI, Leis Locais) estritamente dentro das normas
 * pertencentes à Câmara/Organização ativa do usuário.
 */
export async function searchTenantNormNodes(
  supabase: SupabaseClient,
  opts: {
    targetOrgId: string | null;
    query: string;
    documentId?: string;
    normCode?: string;
    limit?: number;
  }
): Promise<{
  results: TenantNormSearchHit[];
  documents: ChamberNormScope["normDocuments"];
}> {
  if (!opts.targetOrgId || !UUID_REGEX.test(opts.targetOrgId)) {
    return { results: [], documents: [] };
  }

  const { data: docs } = await supabase
    .from("norm_documents")
    .select("id, organization_id, jurisdiction_key, norm_code, norm_number, norm_year, title, last_consolidated_label")
    .eq("organization_id", opts.targetOrgId)
    .eq("is_active", true)
    .order("norm_code", { ascending: true })
    .order("norm_year", { ascending: true });

  const documents = (docs ?? []) as ChamberNormScope["normDocuments"];
  const docMap = new Map(documents.map((d) => [d.id, d]));

  let targetDocIds = documents.map((d) => d.id);
  if (opts.documentId && UUID_REGEX.test(opts.documentId) && docMap.has(opts.documentId)) {
    targetDocIds = [opts.documentId];
  } else if (opts.normCode) {
    targetDocIds = documents.filter((d) => d.norm_code === opts.normCode).map((d) => d.id);
  }

  if (targetDocIds.length === 0) {
    return { results: [], documents };
  }

  const limit = Math.min(40, Math.max(1, opts.limit || 20));
  const cleanQuery = (opts.query || "").trim();
  const baseFields =
    "id, norm_document_id, node_type, code_label, heading, path_breadcrumb, status, clean_text, consolidated_markup, last_change_date, last_change_norm, last_change_summary";

  let rows: TenantNormSearchHit[] = [];

  if (!cleanQuery) {
    const { data } = await supabase
      .from("norm_nodes")
      .select(baseFields)
      .in("norm_document_id", targetDocIds)
      .order("sort_order", { ascending: true })
      .limit(limit);
    rows = (data ?? []) as TenantNormSearchHit[];
  } else {
    const { data: ftsData, error: ftsErr } = await supabase
      .from("norm_nodes")
      .select(baseFields)
      .in("norm_document_id", targetDocIds)
      .textSearch("search_vector", cleanQuery, { type: "websearch", config: "portuguese" })
      .order("sort_order", { ascending: true })
      .limit(limit);

    rows = (ftsData ?? []) as TenantNormSearchHit[];

    if (ftsErr || rows.length === 0) {
      const safeLike = cleanQuery.replace(/[,%()]/g, " ").trim();
      const { data: likeData } = await supabase
        .from("norm_nodes")
        .select(baseFields)
        .in("norm_document_id", targetDocIds)
        .or(`code_label.ilike.%${safeLike}%,heading.ilike.%${safeLike}%,clean_text.ilike.%${safeLike}%`)
        .order("sort_order", { ascending: true })
        .limit(limit);
      rows = (likeData ?? []) as TenantNormSearchHit[];
    }
  }

  return {
    documents,
    results: rows.map((r) => ({
      ...r,
      document: docMap.get(r.norm_document_id) ?? null,
    })),
  };
}

/**
 * Gera atalhos dinâmicos para o Drawer Ctrl+K baseados nas normas reais da Câmara ativa.
 */
export function buildChamberPresets(
  documents: ChamberNormScope["normDocuments"]
): TenantNormPreset[] {
  const hasLom = documents.some((d) => d.norm_code === "LOM");
  const hasRi = documents.some((d) => d.norm_code === "RI");
  if (!hasLom && !hasRi && documents.length === 0) {
    return [];
  }

  const presets: TenantNormPreset[] = [];
  if (hasLom) {
    presets.push(
      { label: "Competência Municipal (LOM)", query: "competência Município", normCode: "LOM" },
      { label: "Iniciativa Exclusiva do Prefeito (LOM)", query: "iniciativa privativa Prefeito", normCode: "LOM" },
      { label: "Sanção, Veto e Promulgação (LOM)", query: "sanção veto promulgação", normCode: "LOM" }
    );
  }
  if (hasRi) {
    presets.push(
      { label: "Mesa Diretora & Eleição (RI)", query: "Mesa Diretora", normCode: "RI" },
      { label: "Quórum de Votação (RI)", query: "quórum maioria absoluta", normCode: "RI" },
      { label: "Comissões Permanentes & Prazos (RI)", query: "Comissão parecer prazo", normCode: "RI" }
    );
  }
  const firstDoc = documents[0];
  if (!hasLom && !hasRi && firstDoc) {
    presets.push(
      { label: "Disposições Gerais", query: "Art.", normCode: firstDoc.norm_code },
      { label: "Competência & Prazos", query: "prazo competência", normCode: firstDoc.norm_code }
    );
  }
  return presets;
}

/**
 * Monta o bloco de contexto legal multi-tenant para rotas de IA (minutas, discursos e resumo de PDF),
 * combinando Normas Vivas da Câmara (`norm_nodes`), artigos estruturados (`legal_norm_articles`)
 * e metadados de `chamber_governance_configs`.
 */
export async function searchTenantLegalContextForAI(
  supabase: SupabaseClient,
  opts: {
    scope: ChamberNormScope;
    topicsText: string;
    limit?: number;
  }
): Promise<{
  promptContext: string;
  hasLocalNorms: boolean;
  sources: Array<{ label: string; summary: string }>;
}> {
  const { scope } = opts;
  const maxItems = Math.min(10, Math.max(2, opts.limit || 6));
  const tokens = tokenizeTopics(opts.topicsText);
  const sources: Array<{ label: string; summary: string }> = [];
  const excerpts: string[] = [];

  if (scope.targetOrgId) {
    // 1. Consulta Normas Vivas da própria Câmara (LOM, RI, Leis)
    const searchQ = tokens.slice(0, 4).join(" ") || "Câmara Municipal";
    const normRes = await searchTenantNormNodes(supabase, {
      targetOrgId: scope.targetOrgId,
      query: searchQ,
      limit: maxItems,
    });

    let pickedNodes = normRes.results;
    if (pickedNodes.length === 0 && scope.normDocuments.length > 0) {
      const fallbackRes = await searchTenantNormNodes(supabase, {
        targetOrgId: scope.targetOrgId,
        query: "",
        limit: Math.min(4, maxItems),
      });
      pickedNodes = fallbackRes.results;
    }

    for (const node of pickedNodes.slice(0, maxItems)) {
      const docTitle = node.document
        ? `${node.document.norm_code} nº ${node.document.norm_number}/${node.document.norm_year}`
        : "Norma Local";
      const snippet = (node.clean_text || node.heading || "").replace(/\s+/g, " ").trim().slice(0, 420);
      excerpts.push(`- [${docTitle} | ${node.code_label}]: ${snippet}`);
      sources.push({
        label: `${docTitle} — ${node.code_label}`,
        summary: snippet.slice(0, 180),
      });
    }

    // 2. Consulta legal_norm_articles isolado por organization_id
    const { data: legacyArticles } = await supabase
      .from("legal_norm_articles")
      .select("article_ref, chapter_title, summary, full_text, topic_tags")
      .eq("organization_id", scope.targetOrgId)
      .eq("is_active", true)
      .limit(30);

    if (legacyArticles && legacyArticles.length > 0) {
      const scored = legacyArticles
        .map((art) => {
          const hay = `${art.article_ref} ${art.chapter_title || ""} ${art.summary} ${(art.topic_tags || []).join(" ")}`.toLowerCase();
          const score = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
          return { art, score };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 4);

      for (const { art } of scored) {
        const snippet = String(art.full_text || art.summary || "").replace(/\s+/g, " ").trim().slice(0, 320);
        const labelTitle = art.chapter_title ? ` — ${art.chapter_title}` : "";
        excerpts.push(`- [${art.article_ref}${labelTitle}]: ${snippet}`);
        if (!sources.some((s) => s.label.includes(art.article_ref as string))) {
          sources.push({
            label: `${art.article_ref}${labelTitle}`,
            summary: String(art.summary || snippet).slice(0, 180),
          });
        }
      }
    }
  }

  const lomLabel = scope.governanceConfig?.lom_citation_label || `Lei Orgânica de ${scope.municipality}`;
  const riLabel = scope.governanceConfig?.ri_citation_label || `Regimento Interno da ${scope.chamberName}`;
  const commissions = scope.governanceConfig?.permanent_commissions?.length
    ? scope.governanceConfig.permanent_commissions.join("; ")
    : "Comissão de Legislação, Justiça e Redação; Comissão de Finanças e Orçamento";
  const districts = scope.governanceConfig?.districts_regions?.length
    ? scope.governanceConfig.districts_regions.join(", ")
    : "Sede Municipal e Zona Rural";

  const hasLocalNorms = excerpts.length > 0 || scope.normDocuments.length > 0;
  const normBlock =
    excerpts.length > 0
      ? `DISPOSITIVOS REAIS DA CÂMARA DE ${scope.municipality.toUpperCase()} (${scope.state}):\n${excerpts.join("\n")}`
      : `ATENÇÃO: A ${scope.chamberName} (${scope.municipality}/${scope.state}) ainda não importou artigos textuais na base de Normas Vivas. Baseie-se estritamente na Constituição Federal/88 e na LC 95/1998; NÃO invente números de artigos específicos nem cite leis de outro município (como Januária).`;

  const promptContext = [
    `CASA LEGISLATIVA ATIVA: ${scope.chamberName} (${scope.municipality} - ${scope.state}) | Total de cadeiras: ${scope.totalSeats}`,
    `DIPLOMAS CONFIGURADOS: ${lomLabel} | ${riLabel}`,
    `COMISSÕES PERMANENTES DA CASA: ${commissions}`,
    `LOCALIDADES / REGIÕES ATENDIDAS: ${districts}`,
    normBlock,
  ].join("\n");

  return {
    promptContext,
    hasLocalNorms,
    sources,
  };
}
