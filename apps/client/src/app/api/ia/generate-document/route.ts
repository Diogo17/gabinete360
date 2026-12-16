import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";
import { callGeminiText, extractJsonObject } from "@/lib/ai/gemini-client";
import {
  findRelevantJanuariaArticles,
  type NormArticleEntry,
} from "@/lib/legislative/presets/januaria-norm-articles";
import { JANUARIA_DOCUMENT_STRUCTURES } from "@/lib/legislative/presets/januaria-document-templates";
import {
  resolveChamberNormScope,
  searchTenantLegalContextForAI,
} from "@/lib/legislative/tenant-norms";
import { runRedFlagChecker } from "@/lib/legislative/red-flag-checker";
import { checkDocumentCompetency } from "@/lib/legislative/competency";
import { buildConfidencePanel } from "@/lib/legislative/confidence-panel";
import { buildDocumentPack } from "@/lib/legislative/document-packs";
import type { DbLegislativeType } from "@/lib/actions/cabinet-management";

export const maxDuration = 60;

const DOCUMENT_TYPE_VALUES = [
  "auto",
  "indicacao",
  "requerimento",
  "mocao",
  "pedido_informacao",
  "projeto_de_lei",
  "projeto_de_lei_complementar",
  "proposta_emenda_lom",
  "projeto_de_resolucao",
  "decreto_legislativo",
  "oficio",
] as const;

type DocTypeKey = (typeof DOCUMENT_TYPE_VALUES)[number];

const GenerateDocumentSchema = z.object({
  organizationId: z.string().uuid().optional(),
  topic: z
    .string()
    .trim()
    .min(5, "Descreva o tema, problema ou objetivo com pelo menos 5 caracteres.")
    .max(3000),
  documentType: z.enum(DOCUMENT_TYPE_VALUES).default("auto"),
  districtOrNeighborhood: z.string().trim().max(160).optional(),
  beneficiaryOrTarget: z.string().trim().max(240).optional(),
  urgencyNote: z.string().trim().max(600).optional(),
  includePack: z.boolean().default(true),
  sourceType: z.enum(["manual", "demand", "inspection", "participation"]).default("manual"),
  sourceId: z.string().uuid().optional(),
});

const DB_TYPE_MAP: Record<Exclude<DocTypeKey, "auto">, DbLegislativeType> = {
  indicacao: "indication",
  requerimento: "requirement",
  pedido_informacao: "requirement",
  oficio: "requirement",
  mocao: "motion",
  projeto_de_lei: "bill_project",
  projeto_de_lei_complementar: "bill_project",
  proposta_emenda_lom: "amendment",
  decreto_legislativo: "decree",
  projeto_de_resolucao: "resolution",
};

const DOC_PREFIX_MAP: Record<Exclude<DocTypeKey, "auto">, string> = {
  indicacao: "IND",
  requerimento: "REQ",
  pedido_informacao: "PINF",
  oficio: "OF",
  mocao: "MOC",
  projeto_de_lei: "PL",
  projeto_de_lei_complementar: "PLC",
  proposta_emenda_lom: "PELOM",
  decreto_legislativo: "DL",
  projeto_de_resolucao: "PR",
};

const DOC_LABEL_MAP: Record<Exclude<DocTypeKey, "auto">, string> = {
  indicacao: "Indicação",
  requerimento: "Requerimento",
  pedido_informacao: "Pedido de Informações",
  oficio: "Ofício Parlamentar",
  mocao: "Moção",
  projeto_de_lei: "Projeto de Lei Ordinária",
  projeto_de_lei_complementar: "Projeto de Lei Complementar",
  proposta_emenda_lom: "Proposta de Emenda à LOM",
  decreto_legislativo: "Projeto de Decreto Legislativo",
  projeto_de_resolucao: "Projeto de Resolução",
};

interface AiGeneratedDocumentPayload {
  selectedDocumentType: Exclude<DocTypeKey, "auto">;
  title: string;
  ementa: string;
  recipientName: string;
  recipientInstitution: string;
  fullText: string;
  justificationSummary: string;
  citedNorms: Array<{
    normCode: "LOM" | "RI" | "CONST" | "OTHER";
    articleRef: string;
    rationale: string;
  }>;
  commissionRoute: string;
  proceduralDeadline: string;
  quorumAndTurns: string;
  requiredAttachments: string[];
  tribunaTalkingPoints: string[];
}

function inferAutoDocumentType(topic: string): Exclude<DocTypeKey, "auto"> {
  const normalized = topic
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (
    normalized.includes("informac") ||
    normalized.includes("esclarec") ||
    normalized.includes("copia") ||
    normalized.includes("prestacao de contas") ||
    normalized.includes("contrato") ||
    normalized.includes("licitac")
  ) {
    return "pedido_informacao";
  }
  if (
    normalized.includes("mocao") ||
    normalized.includes("aplauso") ||
    normalized.includes("pesar") ||
    normalized.includes("repudio") ||
    normalized.includes("congratulac")
  ) {
    return "mocao";
  }
  if (
    normalized.includes("cidadania honoraria") ||
    normalized.includes("titulo de cidadao") ||
    normalized.includes("homenagem")
  ) {
    return "decreto_legislativo";
  }
  if (
    normalized.includes("plano diretor") ||
    normalized.includes("codigo tributario") ||
    normalized.includes("codigo de obras") ||
    normalized.includes("codigo de posturas") ||
    normalized.includes("estatuto") ||
    normalized.includes("zoneamento")
  ) {
    return "projeto_de_lei_complementar";
  }
  if (
    normalized.includes("utilidade publica") ||
    normalized.includes("cria o programa") ||
    normalized.includes("politica municipal") ||
    normalized.includes("semana municipal") ||
    normalized.includes("dia municipal") ||
    normalized.includes("denominacao")
  ) {
    return "projeto_de_lei";
  }
  if (
    normalized.includes("regimento interno") ||
    normalized.includes("comissao interna") ||
    normalized.includes("resolucao da camara")
  ) {
    return "projeto_de_resolucao";
  }
  if (
    normalized.includes("audiencia publica") ||
    normalized.includes("convocacao") ||
    normalized.includes("comissao especial") ||
    normalized.includes("cpi")
  ) {
    return "requerimento";
  }
  // Obras, estradas, patrolamento, iluminação, poço tubular, ambulância, escola rural -> Indicação (evita vício de iniciativa LOM Art. 49)
  return "indicacao";
}

function buildNormativeFallbackDocument(params: {
  topic: string;
  documentType: DocTypeKey;
  districtOrNeighborhood?: string;
  beneficiaryOrTarget?: string;
  urgencyNote?: string;
  legislatorName: string;
  chamberName: string;
  municipality: string;
  suggestedNumber: string;
  lomLabel: string;
  riLabel: string;
  isJanuaria: boolean;
  norms: NormArticleEntry[];
}): AiGeneratedDocumentPayload {
  const selectedType =
    params.documentType === "auto"
      ? inferAutoDocumentType(params.topic)
      : params.documentType;

  const template = params.isJanuaria
    ? JANUARIA_DOCUMENT_STRUCTURES.find((t) => t.documentType === selectedType)
    : undefined;
  const localLabel = params.districtOrNeighborhood
    ? `${params.districtOrNeighborhood} (${params.municipality})`
    : params.municipality;

  const firstNorm = params.norms[0];
  const citedNorms = params.norms.slice(0, 3).map((n) => ({
    normCode: n.normCode,
    articleRef: n.articleRef,
    rationale: n.summary.slice(0, 180),
  }));

  const targetRecipient =
    selectedType === "indicacao" ||
    selectedType === "pedido_informacao" ||
    selectedType === "oficio"
      ? `Excelentíssimo Senhor Prefeito Municipal de ${params.municipality}`
      : `Excelentíssimo Senhor Presidente da ${params.chamberName}`;

  const ementa = `${DOC_LABEL_MAP[selectedType]} visando ${params.topic.trim().replace(/\.$/, "")}${
    params.districtOrNeighborhood ? `, no âmbito de ${params.districtOrNeighborhood}` : ""
  }.`;

  const todayStr = new Date().toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  const sections = [
    `${DOC_LABEL_MAP[selectedType].toUpperCase()} Nº ${params.suggestedNumber}`,
    `EMENTA: ${ementa}`,
    "",
    `Excelentíssimo Senhor Presidente da ${params.chamberName},`,
    "",
    `O(A) Vereador(a) infra-assinado(a), ${params.legislatorName}, no uso das atribuições que lhe conferem a ${params.lomLabel} e o ${params.riLabel} desta Casa Legislativa, vem, respeitosamente, apresentar a presente proposição (${DOC_LABEL_MAP[selectedType]}), nos termos a seguir expostos:`,
    "",
    selectedType === "projeto_de_lei" || selectedType === "projeto_de_lei_complementar"
      ? [
          `Art. 1º Fica instituída, no âmbito do Município de ${params.municipality}, diretriz voltada para: ${params.topic}.`,
          `Art. 2º A implementação observará a disponibilidade orçamentária e financeira do Município, nos termos da Lei Orgânica Municipal e das metas aplicáveis à localidade ${localLabel}.`,
          `Art. 3º Esta Lei entra em vigor na data de sua publicação.`,
        ].join("\n\n")
      : `SOLICITA-SE, após tramitação regimental, o encaminhamento ao ${targetRecipient} para adoção das providências cabíveis relativas a: ${params.topic}${
          params.beneficiaryOrTarget ? ` (Público/alvo: ${params.beneficiaryOrTarget})` : ""
        }${params.districtOrNeighborhood ? `, atendendo diretamente os moradores de ${params.districtOrNeighborhood}` : ""}.`,
    "",
    "JUSTIFICATIVA",
    `A presente iniciativa funda-se no interesse público local e na necessidade concreta relatada junto ao mandato parlamentar em ${localLabel}.${
      params.urgencyNote ? ` Observa-se especial urgência em razão de: ${params.urgencyNote}.` : ""
    }${
      firstNorm
        ? ` Encontra amparo normativo em ${firstNorm.articleRef} (${firstNorm.chapterTitle}): ${firstNorm.summary}`
        : ""
    }`,
    "",
    `Sala das Sessões da ${params.chamberName}, ${todayStr}.`,
    "",
    `${params.legislatorName}`,
    "Vereador(a) — Câmara Municipal",
  ];

  return {
    selectedDocumentType: selectedType,
    title: ementa.slice(0, 140),
    ementa,
    recipientName: targetRecipient,
    recipientInstitution:
      selectedType === "indicacao" || selectedType === "pedido_informacao"
        ? `Prefeitura Municipal de ${params.municipality}`
        : params.chamberName,
    fullText: sections.join("\n"),
    justificationSummary: `Fundamentação jurídica e social apoiada em ${citedNorms
      .map((c) => c.articleRef)
      .join(", ") || `${params.lomLabel} e ${params.riLabel}`}.`,
    citedNorms,
    commissionRoute:
      selectedType === "projeto_de_lei" || selectedType === "projeto_de_lei_complementar"
        ? "Comissão de Legislação, Justiça e Redação e Comissões Temáticas pertinentes"
        : "Leitura no Expediente / Despacho da Presidência ou Plenário conforme Regimento Interno",
    proceduralDeadline: template
      ? `${template.legalBasis} — prazo de comissão ${template.commissionDeadlineDays} dias`
      : "Prazo regimental conforme Lei Orgânica e Regimento Interno vigentes",
    quorumAndTurns:
      selectedType === "proposta_emenda_lom"
        ? "2 turnos e quórum qualificado de 2/3 dos membros da Câmara (CF Art. 29 / LOM)"
        : selectedType === "projeto_de_lei_complementar"
        ? "Quórum de maioria absoluta dos membros conforme Lei Orgânica Municipal"
        : selectedType === "decreto_legislativo"
        ? "Deliberação nos termos do Regimento Interno da Câmara"
        : "Deliberação ordinária conforme Regimento Interno da Casa",
    requiredAttachments:
      template?.draftSections ?? ["Epígrafe", "Ementa", "Preâmbulo", "Texto", "Justificativa"],
    tribunaTalkingPoints: [
      `Contextualizar a demanda da população em ${localLabel}.`,
      `Destacar o embasamento legal em ${citedNorms[0]?.articleRef || params.lomLabel}.`,
      "Cobrar cronograma objetivo de execução ou resposta formal dentro do prazo regimental.",
    ],
  };
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const rawBody = await req.json().catch(() => null);
    const parsed = GenerateDocumentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const input = parsed.data;

    const guard = await requireApiOrgModule({
      supabase,
      req,
      preferredOrgId: input.organizationId,
      moduleKey: "assistive_ai",
    });
    if (!guard.ok) return guard.response;

    const { user, organizationId: orgId } = guard;

    const rateLimit = await checkRateLimitAsync(`ia:generate-doc:${orgId}:${user.id}`, {
      windowMs: 10 * 60 * 1000,
      maxRequests: 20,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Limite de gerações atingido temporariamente. Aguarde alguns minutos." },
        { status: 429 }
      );
    }

    // Carregar contexto do mandato (OP-05: NUNCA consultar a tabela `reports` do cofre sigiloso)
    const [scope, profileRes, recentLegRes, recentDemandsRes, recentInspRes] =
      await Promise.all([
        resolveChamberNormScope(supabase, orgId),
        supabase
          .from("parliamentary_profiles")
          .select(
            "legislator_name, full_name, party, parliamentary_role, municipality, state, jurisdiction, chamber_name, office_address"
          )
          .eq("organization_id", orgId)
          .maybeSingle(),
        supabase
          .from("legislative_items")
          .select("id, type, number, year, title, status")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(6),
        supabase
          .from("demands")
          .select("id, title, location_text, status, priority, protocol")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(4),
        supabase
          .from("inspection_cases")
          .select("id, case_number, title, target_entity, location_text, status")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(4),
      ]);

    const topicsCombined = `${input.topic} ${input.districtOrNeighborhood || ""} ${input.beneficiaryOrTarget || ""}`;
    const tenantLegalCtx = await searchTenantLegalContextForAI(supabase, {
      scope,
      topicsText: topicsCombined,
      limit: 6,
    });

    let sourceContextText = "";
    if (input.sourceId && input.sourceType !== "manual") {
      if (input.sourceType === "demand") {
        const { data: d } = await supabase
          .from("demands")
          .select("title, description, location_text, priority, status, protocol, requester_name")
          .eq("id", input.sourceId)
          .eq("organization_id", orgId)
          .maybeSingle();
        if (d) {
          sourceContextText = `DEMANDA VINCULADA (${d.protocol || "sem protocolo"} | prioridade ${
            d.priority
          } | local: ${d.location_text || "não informado"}): Título="${d.title}". Relato="${
            d.description || ""
          }"`;
        }
      } else if (input.sourceType === "inspection") {
        const { data: c } = await supabase
          .from("inspection_cases")
          .select("case_number, title, scope, target_entity, location_text, findings, action_taken")
          .eq("id", input.sourceId)
          .eq("organization_id", orgId)
          .maybeSingle();
        if (c) {
          sourceContextText = `CASO DE FISCALIZAÇÃO (${c.case_number || "em apuração"} | alvo: ${
            c.target_entity || "órgão público"
          } | local: ${c.location_text || "não informado"}): Título="${c.title}". Constatações="${
            c.findings || ""
          }"`;
        }
      } else if (input.sourceType === "participation") {
        const { data: p } = await supabase
          .from("popular_participation")
          .select("title, description, category, status, votes_count")
          .eq("id", input.sourceId)
          .eq("organization_id", orgId)
          .maybeSingle();
        if (p) {
          sourceContextText = `SUGESTÃO POPULAR PARTICIPATIVA (${p.votes_count || 0} apoios | categoria ${
            p.category || "geral"
          }): Título="${p.title}". Descrição="${p.description || ""}"`;
        }
      }
    }

    const profile = profileRes.data;
    const legislatorName =
      profile?.full_name || profile?.legislator_name || "Vereador(a) do Mandato";
    const partySuffix = profile?.party ? ` (${profile.party})` : "";
    const municipality = profile?.municipality || scope.municipality || "Município";
    const stateUf = profile?.state || scope.state || "MG";
    const chamberName =
      profile?.chamber_name || scope.chamberName || `Câmara Municipal de ${municipality}-${stateUf}`;
    const lomLabel = scope.governanceConfig?.lom_citation_label || `Lei Orgânica de ${municipality}`;
    const riLabel = scope.governanceConfig?.ri_citation_label || `Regimento Interno da ${chamberName}`;

    const rankedStaticNorms: NormArticleEntry[] = scope.isJanuaria
      ? findRelevantJanuariaArticles(topicsCombined, input.documentType, 4)
      : [];

    const tenantEntries: NormArticleEntry[] = tenantLegalCtx.sources.map((s) => ({
      jurisdictionKey: scope.jurisdictionKey,
      normCode: s.label.startsWith("RI") ? "RI" : "LOM",
      normTitle: s.label,
      articleRef: s.label,
      chapterTitle: scope.chamberName,
      topicTags: [],
      appliesTo: [],
      summary: s.summary,
      fullText: s.summary,
    }));

    const seenRefs = new Set<string>();
    const relevantNorms: NormArticleEntry[] = [];
    for (const art of [...tenantEntries, ...rankedStaticNorms]) {
      if (!seenRefs.has(art.articleRef)) {
        seenRefs.add(art.articleRef);
        relevantNorms.push(art);
      }
      if (relevantNorms.length >= 6) break;
    }

    const currentYear = new Date().getFullYear();
    const sameYearCount = (recentLegRes.data ?? []).filter((item) => item.year === currentYear).length;
    const suggestedSeq = String(sameYearCount + 1).padStart(3, "0");
    const prelimNumber = `${
      DOC_PREFIX_MAP[
        input.documentType === "auto"
          ? inferAutoDocumentType(input.topic)
          : input.documentType
      ]
    }-${suggestedSeq}/${currentYear}`;
    const todayStr = new Date().toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });

    const systemPrompt = [
      "Você é o Consultor Legislativo e Redator Parlamentar Sênior do Gabinete Digital 360°.",
      `Você redige proposições oficiais perfeitamente compatíveis com a ${chamberName} (${municipality}/${stateUf}), observando ${lomLabel} e ${riLabel}.`,
      "REGRAS CONSTITUCIONAIS E REGIMENTAIS INVIOLÁVEIS:",
      "1. Iniciativa Exclusiva do Prefeito (CF Art. 61 § 1º): Se o usuário pedir criação de cargo, reajuste salarial de servidor do Executivo, criação/estruturação de Secretaria ou lei que imponha despesa orçamentária obrigatória direta ao Executivo, NÃO gere Projeto de Lei com vício de iniciativa — selecione `indicacao` ou `requerimento`/`pedido_informacao` orientando o encaminhamento ao Executivo.",
      "2. Técnica Legislativa (LC 95/1998): Mantenha Epígrafe, Ementa, Preâmbulo, Articulado e Justificativa coerentes com os diplomas informados no contexto.",
      "3. Nunca cite leis, decretos ou números de artigos pertencentes a outro município que não esteja listado no contexto normativo da Casa ativa.",
      "4. Nunca invente fatos, números de contratos ou valores financeiros não fornecidos no contexto.",
      "Responda EXCLUSIVAMENTE em JSON válido (sem markdown extra), seguindo exatamente o schema solicitado.",
    ].join("\n");

    const userPrompt = [
      `PARLAMENTAR: ${legislatorName}${partySuffix} — ${profile?.parliamentary_role || "Vereador"} de ${municipality}-${stateUf}`,
      `SOLICITAÇÃO DO GABINETE / TÓPICO: ${input.topic}`,
      `ESPÉCIE SOLICITADA: ${
        input.documentType === "auto"
          ? "AUTO (escolha a espécie juridicamente correta conforme LOM e Regimento Interno da Casa)"
          : `${input.documentType} (${DOC_LABEL_MAP[input.documentType]})`
      }`,
      input.districtOrNeighborhood
        ? `BAIRRO / DISTRITO / COMUNIDADE: ${input.districtOrNeighborhood}`
        : "",
      input.beneficiaryOrTarget
        ? `ÓRGÃO DESTINATÁRIO / PÚBLICO BENEFICIÁRIO: ${input.beneficiaryOrTarget}`
        : "",
      input.urgencyNote ? `URGÊNCIA / CONTEXTO ADICIONAL: ${input.urgencyNote}` : "",
      `NUMERAÇÃO E DATA DO DOCUMENTO: Utilize exatamente "${prelimNumber}" e a data "${todayStr}". NÃO desenhe linhas de assinatura com underscores ("____") nem deixe lacunas como "XXXX" ou "[inserir]"; finalize diretamente com o nome completo e cargo do(a) parlamentar.`,
      sourceContextText ? `ORIGEM NO SISTEMA: ${sourceContextText}` : "",
      "",
      tenantLegalCtx.promptContext,
      "",
      "ARTIGOS NORMATIVOS INDEXADOS RELEVANTES:",
      ...(relevantNorms.length > 0
        ? relevantNorms.map(
            (n) => `- [${n.normCode} | ${n.articleRef}] ${n.chapterTitle}: ${n.summary}\n  Texto-chave: ${n.fullText}`
          )
        : ["- Nenhum dispositivo específico cadastrado ainda para esta cidade; utilize técnica legislativa constitucional geral sem inventar numeração de artigos locais."]),
      "",
      "EXEMPLOS DE TRAMITAÇÃO RECENTE DO GABINETE (para evitar duplicidade RI Art. 156):",
      ...((recentLegRes.data ?? []).map(
        (l) => `- ${l.number} (${l.type}, status ${l.status}): ${l.title}`
      ) || ["- Nenhuma proposição recente cadastrada"]),
      "",
      "DEMANDAS E FISCALIZAÇÕES RECENTES PARA CONTEXTUALIZAÇÃO:",
      ...((recentDemandsRes.data ?? []).map(
        (d) => `- Demanda ${d.protocol || ""}: ${d.title} (${d.location_text || "geral"})`
      )),
      ...((recentInspRes.data ?? []).map(
        (c) => `- Fiscalização ${c.case_number || ""}: ${c.title} (${c.target_entity || ""})`
      )),
      "",
      "Retorne EXATAMENTE este objeto JSON:",
      JSON.stringify(
        {
          selectedDocumentType:
            "um dentre: indicacao | requerimento | mocao | pedido_informacao | projeto_de_lei | projeto_de_lei_complementar | proposta_emenda_lom | projeto_de_resolucao | decreto_legislativo | oficio",
          title: "Título objetivo até 120 caracteres",
          ementa: "Ementa formal completa conforme técnica legislativa",
          recipientName: "Autoridade destinatária formal",
          recipientInstitution: "Órgão ou Casa destinatária",
          fullText:
            `TEXTO INTEGRAL DA PROPOSIÇÃO pronto para protocolo e impressão (incluindo Epígrafe com numeração sugerida, Ementa, Preâmbulo citando ${lomLabel} e ${riLabel}, Artigos ou Dispositivo principal, Justificativa fundamentada e Fecho oficial de ${municipality}-${stateUf})`,
          justificationSummary: "Resumo executivo da fundamentação jurídica e social (2-3 linhas)",
          citedNorms: [
            {
              normCode: "LOM ou RI ou CONST",
              articleRef: "Dispositivo normativo ou norma aplicável do município ativo",
              rationale: "Como este artigo fundamenta a proposição",
            },
          ],
          commissionRoute: "Comissões permanentes competentes da Câmara",
          proceduralDeadline: "Prazos regimentais/LOM aplicáveis",
          quorumAndTurns: "Turnos de votação e quórum exigido",
          requiredAttachments: ["Lista de documentos/anexos exigidos no protocolo, se houver"],
          tribunaTalkingPoints: ["3 tópicos objetivos para defesa oral na Tribuna"],
        },
        null,
        2
      ),
    ]
      .filter(Boolean)
      .join("\n");

    const aiRes = await callGeminiText({
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      maxOutputTokens: 4096,
      responseMimeType: "application/json",
    });

    let generationMode: "gemini_ai" | "normative_fallback" = "gemini_ai";
    let usedModel = aiRes.ok ? aiRes.model : "normative-engine";
    let docPayload: AiGeneratedDocumentPayload | null = null;

    if (aiRes.ok) {
      const parsedJson = extractJsonObject<
        Partial<Omit<AiGeneratedDocumentPayload, "selectedDocumentType">> & {
          selectedDocumentType?: string;
        }
      >(aiRes.text);
      if (parsedJson && typeof parsedJson.fullText === "string" && parsedJson.fullText.trim().length > 40) {
        const candidateDocType = parsedJson.selectedDocumentType as DocTypeKey | undefined;
        const chosenType: Exclude<DocTypeKey, "auto"> =
          candidateDocType &&
          DOCUMENT_TYPE_VALUES.includes(candidateDocType) &&
          candidateDocType !== "auto"
            ? candidateDocType
            : input.documentType === "auto"
            ? inferAutoDocumentType(input.topic)
            : input.documentType;

        docPayload = {
          selectedDocumentType: chosenType,
          title: (parsedJson.title || parsedJson.ementa || input.topic).trim().slice(0, 180),
          ementa: (parsedJson.ementa || parsedJson.title || input.topic).trim(),
          recipientName:
            parsedJson.recipientName?.trim() ||
            `Excelentíssimo Senhor Prefeito Municipal de ${municipality}`,
          recipientInstitution:
            parsedJson.recipientInstitution?.trim() || chamberName,
          fullText: parsedJson.fullText
            .replace(/^\s*_{4,}\s*$/gm, "")
            .replace(/\n{3,}/g, "\n\n")
            .trim(),
          justificationSummary:
            parsedJson.justificationSummary?.trim() ||
            `Fundamentação alinhada a ${lomLabel} e ${riLabel}.`,
          citedNorms: Array.isArray(parsedJson.citedNorms)
            ? parsedJson.citedNorms.slice(0, 6)
            : [],
          commissionRoute:
            parsedJson.commissionRoute?.trim() ||
            "Comissão de Legislação, Justiça e Redação e Comissão Temática pertinente",
          proceduralDeadline:
            parsedJson.proceduralDeadline?.trim() || "Prazos conforme LOM e RI vigentes",
          quorumAndTurns:
            parsedJson.quorumAndTurns?.trim() || "Rito ordinário conforme Regimento Interno",
          requiredAttachments: Array.isArray(parsedJson.requiredAttachments)
            ? parsedJson.requiredAttachments
            : [],
          tribunaTalkingPoints: Array.isArray(parsedJson.tribunaTalkingPoints)
            ? parsedJson.tribunaTalkingPoints
            : [],
        };
      }
    }

    if (!docPayload) {
      generationMode = "normative_fallback";
      usedModel = "normative-fallback";
      docPayload = buildNormativeFallbackDocument({
        topic: input.topic,
        documentType: input.documentType,
        districtOrNeighborhood: input.districtOrNeighborhood,
        beneficiaryOrTarget: input.beneficiaryOrTarget,
        urgencyNote: input.urgencyNote,
        legislatorName,
        chamberName,
        municipality: `${municipality}-${stateUf}`,
        suggestedNumber: prelimNumber,
        lomLabel,
        riLabel,
        isJanuaria: scope.isJanuaria,
        norms: relevantNorms,
      });
    }

    const finalType = docPayload.selectedDocumentType;
    const suggestedNumber = `${DOC_PREFIX_MAP[finalType]}-${suggestedSeq}/${currentYear}`;
    const dbLegislativeType = DB_TYPE_MAP[finalType];

    // Rodar checagem local de riscos jurídicos, competência e completude documental
    const redFlags = runRedFlagChecker({
      documentType: finalType,
      content: `${docPayload.title}\n${docPayload.ementa}\n${docPayload.fullText}`,
      hasLocalNormConfigured: relevantNorms.length > 0,
      hasJustification: docPayload.fullText.toLowerCase().includes("justific"),
      profileJurisdiction: profile?.jurisdiction || "municipal",
    });

    const competencyAlerts = checkDocumentCompetency({
      jurisdiction: profile?.jurisdiction || "municipal",
      kind: finalType,
      content: `${docPayload.ementa}\n${docPayload.fullText}`,
      hasLocalNormConfigured: relevantNorms.length > 0,
    });

    const verifiedSourcesCount =
      relevantNorms.length + (sourceContextText ? 1 : 0);

    const confidencePanel = buildConfidencePanel({
      providedFieldsCount: [
        docPayload.title,
        docPayload.ementa,
        docPayload.fullText,
        docPayload.recipientName,
        docPayload.justificationSummary,
      ].filter((v) => v && v.trim().length > 0).length,
      requiredFieldsCount: 5,
      verifiedSourcesCount,
      unverifiedReferencesCount: 0,
      redFlagsCount: redFlags.length + competencyAlerts.filter((a) => a.level === "warning").length,
    });

    const documentPack = input.includePack
      ? buildDocumentPack({
          title: docPayload.title,
          subject: docPayload.ementa,
          recipientName: docPayload.recipientName,
          recipientInstitution: docPayload.recipientInstitution,
          includeInspectionReport: input.sourceType === "inspection",
          includeProtocolChecklist: true,
        })
      : [];

    return NextResponse.json({
      success: true,
      organizationId: orgId,
      generationMode,
      model: usedModel,
      ...(aiRes.ok ? {} : { aiFallbackReason: aiRes.error }),
      document: {
        ...docPayload,
        documentTypeLabel: DOC_LABEL_MAP[finalType],
        dbLegislativeType,
        suggestedNumber,
        year: currentYear,
        legislatorName,
        chamberName,
      },
      redFlags,
      competencyAlerts,
      confidencePanel,
      documentPack,
      normArticlesUsed: relevantNorms.map((n) => ({
        normCode: n.normCode,
        articleRef: n.articleRef,
        chapterTitle: n.chapterTitle,
        summary: n.summary,
      })),
      contextSummary: {
        hasSourceLink: Boolean(sourceContextText),
        recentDemandsCount: (recentDemandsRes.data ?? []).length,
        recentInspectionsCount: (recentInspRes.data ?? []).length,
        recentLegislativeCount: (recentLegRes.data ?? []).length,
      },
    });
  } catch (err: unknown) {
    console.error("[IA GenerateDocument Error]:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erro interno ao gerar documentação legislativa com IA.",
      },
      { status: 500 }
    );
  }
}
