import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { requireModuleEnabled } from "@/lib/tenant/entitlements";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";
import { callGeminiMultimodal, extractJsonObject } from "@/lib/ai/gemini-client";
import { DOCUMENT_MATRIX, getDocumentMatrixSpec, isSimilarChecklistLabel } from "@/lib/legislative/document-matrix";
import {
  resolveChamberNormScope,
  searchTenantLegalContextForAI,
} from "@/lib/legislative/tenant-norms";
import { runRedFlagChecker } from "@/lib/legislative/red-flag-checker";
import { checkDocumentCompetency } from "@/lib/legislative/competency";
import type {
  DocumentIngestionPayload,
  DocumentIngestionSimilarityMatch,
  LegislativeType,
} from "@gabinete360/types";

export const maxDuration = 60;

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
const SUPPORTED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

const VALID_MATRIX_TYPES = new Set<string>(DOCUMENT_MATRIX.map((d) => d.type));

const STOPWORDS = new Set([
  "para", "sobre", "municipal", "municipio", "januaria", "camara", "vereador",
  "projeto", "dispoe", "institui", "cria", "altera", "decreto", "resolucao",
  "requerimento", "indicacao", "mocao", "outros", "providencias", "artigo",
  "cidade", "publica", "publico", "estado", "minas", "gerais", "atraves",
]);

interface GeminiPdfExtraction {
  detected_type?: string;
  number?: string;
  year?: number;
  title?: string;
  ementa?: string;
  executive_summary?: string;
  impact_bullets?: string[];
  authorship?: string;
  recipient?: string;
  content?: string;
  referenced_laws?: string[];
  recommended_commissions?: string[];
  competency_alerts?: string[];
  missing_attachments?: Array<{
    label?: string;
    legal_basis?: string;
    is_required?: boolean;
  }>;
  suggested_dispatch?: string;
}

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminSupabase(url, key);
}

function resolveDetectedType(rawType: string | undefined, hintType: string | undefined, fileName: string): LegislativeType {
  const cleanRaw = (rawType || "").trim();
  if (VALID_MATRIX_TYPES.has(cleanRaw)) {
    return cleanRaw as LegislativeType;
  }
  const cleanHint = (hintType || "").trim();
  if (VALID_MATRIX_TYPES.has(cleanHint)) {
    return cleanHint as LegislativeType;
  }

  const lower = `${cleanRaw} ${fileName}`.toLowerCase();
  if (lower.includes("pelom") || lower.includes("emenda a lei organica") || lower.includes("emenda à lei orgânica")) {
    return "pelom";
  }
  if (lower.includes("lei complementar") || /\bplc\b/.test(lower)) return "bill_complementary";
  if (lower.includes("utilidade publica") || lower.includes("utilidade pública")) return "public_utility";
  if (lower.includes("cidadania") || lower.includes("cidadao honorario")) return "honorary_citizenship";
  if (lower.includes("concessao") || lower.includes("permissao") || lower.includes("alienacao") || lower.includes("doacao")) {
    return "concession_act";
  }
  if (lower.includes("cargo") || lower.includes("comissao") || lower.includes("cpi")) return "chamber_org_act";
  if (lower.includes("altera") || lower.includes("revoga")) return "amendment_law";
  if (lower.includes("requerimento")) return "requirement";
  if (lower.includes("indicacao") || lower.includes("indicação")) return "indication";
  if (lower.includes("mocao") || lower.includes("moção")) return "motion";
  if (lower.includes("portaria")) return "ordinance";
  if (lower.includes("ordem de servico")) return "service_order";
  if (lower.includes("contrato") || lower.includes("convenio") || lower.includes("aditivo")) return "contract_agreement";
  if (lower.includes("certidao") || lower.includes("certidão")) return "certificate";
  if (lower.includes("veto")) return "veto_message";
  if (lower.includes("autografo") || lower.includes("autógrafo")) return "autograph";
  if (lower.includes("parecer")) return "committee_opinion";
  if (lower.includes("despacho")) return "dispatch";
  if (lower.includes("oficio") || lower.includes("ofício")) return "official_letter";
  if (lower.includes("resolucao") || lower.includes("resolução")) return "resolution";
  if (lower.includes("decreto")) return "decree";
  if (lower.includes("ata")) return "minutes";
  return "bill_ordinary";
}

function tokenizeSignificantWords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
    )
  ).slice(0, 12);
}

function buildFallbackPayload(
  fileName: string,
  detectedType: LegislativeType,
  defaultCommissions: string[]
): DocumentIngestionPayload {
  const cleanName = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const numMatch = cleanName.match(/(\d{1,4}\s*[-/]\s*20\d{2})/);
  const number = numMatch?.[1]
    ? numMatch[1].replace(/\s+/g, "")
    : `PDF-${String(new Date().getMonth() + 1).padStart(2, "0")}/${new Date().getFullYear()}`;
  const spec = getDocumentMatrixSpec(detectedType);
  return {
    number,
    year: new Date().getFullYear(),
    title: cleanName || spec.label,
    ementa: `Documento importado de PDF (${fileName}) — conferir campos antes de protocolar.`,
    summary: `Arquivo ${fileName} enviado ao Storage privado. Preencha ou revise os campos extraídos.`,
    executive_summary:
      `O arquivo "${fileName}" foi armazenado com segurança e pré-classificado como ${spec.label} (${spec.shortTag}). A leitura automática via IA não retornou resposta completa neste instante; revise a ementa e o texto no painel ao lado.`,
    impact_bullets: [
      `Classificação sugerida: ${spec.label} (${spec.quorumLabel}, ${spec.turns} turno(s)).`,
      `Base regimental: ${spec.legalBasis}.`,
    ],
    authorship: "",
    recipient: "Presidência da Câmara Municipal / Mesa Diretora",
    content: "",
    referenced_laws: [],
    recommended_commissions:
      defaultCommissions.length > 0
        ? defaultCommissions.slice(0, 2)
        : ["Comissão de Legislação, Justiça e Redação"],
    competency_alerts: [],
    missing_attachments: spec.defaultChecklists.map((c) => ({
      label: c.label,
      legal_basis: c.legalBasis,
      is_required: c.isRequired,
    })),
    suggested_dispatch: `À Secretaria Legislativa para autuação e distribuição à(s) comissão(ões) competente(s).`,
    commission_deadline_days: spec.commissionDeadlineDays,
    quorum_rule: spec.quorum,
    turns_required: spec.turns,
    analysis_mode: "fallback_metadata",
  };
}

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const rawOrgId = req.nextUrl.searchParams.get("organizationId") || "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawOrgId)) {
      return NextResponse.json({ error: "organizationId obrigatório." }, { status: 400 });
    }

    const guard = await requireApiOrgModule({
      supabase,
      req,
      preferredOrgId: rawOrgId,
      moduleKey: "legislative",
    });
    if (!guard.ok) return guard.response;
    const { organizationId } = guard;

    const page = Math.max(1, Number(req.nextUrl.searchParams.get("page") || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 25)));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data: rows, error, count } = await supabase
      .from("document_ingestions")
      .select("*", { count: "exact" })
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const storageClient = getAdminSupabase() ?? supabase;
    const enriched = await Promise.all(
      (rows ?? []).map(async (row) => {
        const { data: signed } = await storageClient.storage
          .from(row.storage_bucket || "chamber-documents")
          .createSignedUrl(row.storage_path, 3600);
        return {
          ...row,
          signedUrl: signed?.signedUrl ?? null,
        };
      })
    );

    return NextResponse.json({
      success: true,
      items: enriched,
      pagination: { page, limit: pageSize, total: count ?? enriched.length },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao listar ingestões de PDF." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const rate = await checkRateLimitAsync(`ia_pdf_ingest:${user.id}`, {
      windowMs: 60_000,
      maxRequests: 15,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Limite temporário de envio de PDFs atingido. Aguarde alguns segundos." },
        { status: 429 }
      );
    }

    const formData = await req.formData();
    const rawFile = formData.get("file");
    const orgIdInput = String(formData.get("organizationId") || "").trim();
    const hintType = String(formData.get("hintType") || "").trim();

    if (!(rawFile instanceof File)) {
      return NextResponse.json({ error: "Envie um arquivo PDF válido no campo 'file'." }, { status: 400 });
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgIdInput)) {
      return NextResponse.json({ error: "Organização inválida." }, { status: 400 });
    }
    if (rawFile.size <= 0 || rawFile.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: "O arquivo deve ter entre 1 byte e 50 MB." },
        { status: 400 }
      );
    }

    let resolvedMime = rawFile.type;
    if ((!resolvedMime || resolvedMime === "application/octet-stream") && rawFile.name.toLowerCase().endsWith(".pdf")) {
      resolvedMime = "application/pdf";
    }
    if (!SUPPORTED_MIME_TYPES.has(resolvedMime)) {
      return NextResponse.json(
        { error: `Formato não suportado (${resolvedMime}). Envie PDF, PNG, JPEG ou WEBP.` },
        { status: 400 }
      );
    }

    // Verifica membership ativa e módulo legislativo/IA
    const { data: membership } = await supabase
      .from("memberships")
      .select("id, role")
      .eq("organization_id", orgIdInput)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!membership) {
      return NextResponse.json({ error: "Acesso negado a esta organização." }, { status: 403 });
    }

    const modCheck = await requireModuleEnabled(orgIdInput, "legislative");
    if (!modCheck.ok) {
      return NextResponse.json({ error: modCheck.error }, { status: modCheck.status });
    }

    const { data: orgRow } = await supabase
      .from("organizations")
      .select("id, name, kind, parent_chamber_org_id, municipality, state")
      .eq("id", orgIdInput)
      .maybeSingle();

    const chamberOrgId =
      orgRow?.kind === "chamber"
        ? orgRow.id
        : orgRow?.parent_chamber_org_id || null;

    const arrayBuf = await rawFile.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const sha256 = createHash("sha256").update(buffer).digest("hex");

    // Checa duplicata exata pelo hash SHA-256 antes ou informa no retorno
    const { data: existingDup } = await supabase
      .from("document_ingestions")
      .select("id, file_name, status, legislative_item_id, created_at")
      .eq("organization_id", orgIdInput)
      .eq("file_sha256", sha256)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const year = new Date().getFullYear();
    const cleanExt = (rawFile.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "") || "pdf";
    const storagePath = `${orgIdInput}/ingestions/${year}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}.${cleanExt}`;

    const storageClient = getAdminSupabase() ?? supabase;
    const { error: uploadErr } = await storageClient.storage
      .from("chamber-documents")
      .upload(storagePath, buffer, {
        upsert: false,
        contentType: resolvedMime,
      });

    if (uploadErr) {
      return NextResponse.json(
        { error: `Erro ao gravar arquivo no Storage privado: ${uploadErr.message}` },
        { status: 500 }
      );
    }

    const { data: ingestionRow, error: insErr } = await supabase
      .from("document_ingestions")
      .insert({
        organization_id: orgIdInput,
        chamber_organization_id: chamberOrgId,
        file_name: rawFile.name,
        file_size_bytes: rawFile.size,
        mime_type: resolvedMime,
        storage_bucket: "chamber-documents",
        storage_path: storagePath,
        file_sha256: sha256,
        status: "processing",
        created_by: user.id,
      })
      .select("*")
      .single();

    if (insErr || !ingestionRow) {
      return NextResponse.json(
        { error: insErr?.message || "Falha ao registrar ingestão do PDF." },
        { status: 500 }
      );
    }

    const scope = await resolveChamberNormScope(supabase, orgIdInput);
    const tenantLegalCtx = await searchTenantLegalContextForAI(supabase, {
      scope,
      topicsText: `${rawFile.name} ${hintType}`,
      limit: 5,
    });
    const lomLabel = scope.governanceConfig?.lom_citation_label || `Lei Orgânica de ${scope.municipality}`;
    const riLabel = scope.governanceConfig?.ri_citation_label || `Regimento Interno da ${scope.chamberName}`;
    const defaultCommissions = scope.governanceConfig?.permanent_commissions ?? [];

    const matrixCatalog = DOCUMENT_MATRIX.map(
      (d) => `- "${d.type}" (${d.shortTag}): ${d.label} | Quórum: ${d.quorum} | Base: ${d.legalBasis}`
    ).join("\n");

    const systemPrompt = [
      `Você é um Procurador Legislativo e Secretário Parlamentar especialista na legislação da ${scope.chamberName} (${scope.municipality}/${scope.state}), observando ${lomLabel} e ${riLabel}.`,
      "Sua tarefa é analisar integralmente o documento PDF/imagem anexado (inclusive se for digitalizado/escaneado) e extrair todos os metadados estruturados em JSON estrito para preencher o sistema da Câmara.",
      "Classifique o documento utilizando EXATAMENTE uma das chaves válidas de `detected_type` abaixo:",
      matrixCatalog,
      "",
      "Regras obrigatórias de conferência legislativa:",
      "- Projetos de cargos/salários do Executivo, Secretarias, orçamento ou tributos costumam ser de iniciativa exclusiva do Prefeito (CF Art. 61 § 1º / LOM).",
      "- Projetos de organização administrativa e pessoal interno da Câmara competem à Mesa Diretora.",
      "- Declaração de Utilidade Pública, concessões, convênios e alterações normativas exigem anexos e transcrições previstos no Regimento Interno local.",
      "- Nunca cite leis ou números de artigos pertencentes a outro município diferente do informado no contexto ativo.",
      "",
      "Responda EXCLUSIVAMENTE um objeto JSON válido com estas chaves:",
      '{ "detected_type": string, "number": string, "year": number, "title": string, "ementa": string, "executive_summary": string, "impact_bullets": string[], "authorship": string, "recipient": string, "content": string, "referenced_laws": string[], "recommended_commissions": string[], "competency_alerts": string[], "missing_attachments": [{"label": string, "legal_basis": string, "is_required": boolean}], "suggested_dispatch": string }',
    ].join("\n");

    const userPrompt = [
      `Organização ativa: ${scope.chamberName} (${scope.municipality}/${scope.state}).`,
      tenantLegalCtx.promptContext,
      `Nome do arquivo enviado: "${rawFile.name}".`,
      hintType ? `Dica de classificação selecionada pelo usuário: "${hintType}".` : "",
      "Leia todas as páginas do documento, produza um resumo executivo claro em português, extraia a ementa, número, autoria e texto estruturado completo (preservando artigos, parágrafos, incisos ou tópicos), liste os anexos obrigatórios aplicáveis e proponha o despacho inicial.",
    ]
      .filter(Boolean)
      .join("\n");

    const geminiRes = await callGeminiMultimodal({
      systemPrompt,
      userPrompt,
      fileBuffer: buffer,
      mimeType: resolvedMime,
      fileName: rawFile.name,
      temperature: 0.15,
      maxOutputTokens: 6144,
      responseMimeType: "application/json",
      timeoutMs: 55000,
    });

    const parsedAi = geminiRes.ok ? extractJsonObject<GeminiPdfExtraction>(geminiRes.text) : null;
    const detectedType = resolveDetectedType(parsedAi?.detected_type, hintType, rawFile.name);
    const spec = getDocumentMatrixSpec(detectedType);

    let payload: DocumentIngestionPayload;
    let aiModelUsed: string | null = null;

    if (parsedAi && (parsedAi.title || parsedAi.ementa || parsedAi.executive_summary || parsedAi.content)) {
      aiModelUsed = geminiRes.ok ? geminiRes.model : null;
      const aiTitle = (parsedAi.title || parsedAi.ementa || rawFile.name.replace(/\.[^.]+$/, "")).trim();
      const aiEmenta = (parsedAi.ementa || aiTitle).trim();
      const aiContent = (parsedAi.content || aiEmenta).trim();
      const rawYear = Number(parsedAi.year);
      const validYear = Number.isFinite(rawYear) && rawYear >= 2000 && rawYear <= 2100 ? rawYear : year;

      const redFlags = runRedFlagChecker({
        documentType: detectedType,
        content: `${aiTitle}\n${aiEmenta}\n${aiContent}`,
        hasLocalNormConfigured: true,
        hasJustification: true,
        profileJurisdiction: "municipal",
      }).map((rf) => `${rf.title}: ${rf.description}`);

      const compAlerts = checkDocumentCompetency({
        jurisdiction: "municipal",
        kind: detectedType,
        content: `${aiTitle}\n${aiEmenta}\n${aiContent}`,
        hasLocalNormConfigured: true,
      }).map((a) => a.message);

      const mergedAlerts = Array.from(
        new Set([...(parsedAi.competency_alerts ?? []), ...redFlags, ...compAlerts].filter(Boolean))
      );

      const aiMissing = (parsedAi.missing_attachments ?? [])
        .filter((m) => m && typeof m.label === "string" && m.label.trim().length > 0)
        .map((m) => ({
          label: m.label!.trim(),
          legal_basis: m.legal_basis?.trim() || spec.legalBasis,
          is_required: m.is_required ?? true,
        }));

      const mergedChecklists = [
        ...spec.defaultChecklists.map((d) => ({
          label: d.label,
          legal_basis: d.legalBasis,
          is_required: d.isRequired,
        })),
      ];
      for (const item of aiMissing) {
        if (!mergedChecklists.some((c) => isSimilarChecklistLabel(c.label, item.label))) {
          mergedChecklists.push(item);
        }
      }

      payload = {
        number: (parsedAi.number || "").trim() || `${spec.shortTag}-001/${validYear}`,
        year: validYear,
        title: aiTitle.slice(0, 200),
        ementa: aiEmenta,
        summary: aiEmenta,
        executive_summary:
          (parsedAi.executive_summary || "").trim() ||
          aiEmenta,
        impact_bullets: Array.isArray(parsedAi.impact_bullets) ? parsedAi.impact_bullets.slice(0, 6) : [],
        authorship: (parsedAi.authorship || "").trim(),
        recipient: (parsedAi.recipient || "").trim() || "Presidência da Câmara / Plenário",
        content: aiContent,
        referenced_laws: Array.isArray(parsedAi.referenced_laws) ? parsedAi.referenced_laws : [],
        recommended_commissions:
          Array.isArray(parsedAi.recommended_commissions) && parsedAi.recommended_commissions.length > 0
            ? parsedAi.recommended_commissions
            : defaultCommissions.length > 0
              ? defaultCommissions.slice(0, 1)
              : ["Comissão de Legislação, Justiça e Redação"],
        competency_alerts: mergedAlerts,
        missing_attachments: mergedChecklists,
        suggested_dispatch:
          (parsedAi.suggested_dispatch || "").trim() ||
          `Recebo e determino a autuação como ${spec.label} (${spec.shortTag}), com encaminhamento às Comissões competentes conforme ${riLabel}.`,
        commission_deadline_days: spec.commissionDeadlineDays,
        quorum_rule: spec.quorum,
        turns_required: spec.turns,
        analysis_mode: "gemini_multimodal",
      };
    } else {
      payload = buildFallbackPayload(rawFile.name, detectedType, defaultCommissions);
      if (!geminiRes.ok) {
        payload.competency_alerts = [
          `Aviso da leitura automática: ${geminiRes.error}. Revise os campos manualmente com apoio do visualizador de PDF ao lado.`,
        ];
      }
    }

    // Verificação de Semelhança Regimental (RI Art. 156 / LOM Art. 54)
    const keywords = tokenizeSignificantWords(`${payload.title || ""} ${payload.ementa || ""}`);
    let similarityMatches: DocumentIngestionSimilarityMatch[] = [];
    if (keywords.length > 0) {
      let query = supabase
        .from("legislative_items")
        .select("id, number, title, summary, type, status, year")
        .eq("year", payload.year || year)
        .limit(40);

      if (chamberOrgId) {
        query = query.or(`organization_id.eq.${orgIdInput},chamber_organization_id.eq.${chamberOrgId}`);
      } else {
        query = query.eq("organization_id", orgIdInput);
      }

      const { data: candidates } = await query;
      similarityMatches = (candidates ?? [])
        .map((c) => {
          const candWords = new Set(tokenizeSignificantWords(`${c.title} ${c.summary || ""}`));
          const overlap = keywords.filter((kw) => candWords.has(kw)).length;
          return {
            id: c.id as string,
            number: c.number as string,
            title: c.title as string,
            type: c.type as string,
            status: c.status as string,
            year: Number(c.year),
            overlapScore: overlap,
          };
        })
        .filter((m) => m.overlapScore >= 2)
        .sort((a, b) => b.overlapScore - a.overlapScore)
        .slice(0, 5);
    }

    const { data: updatedRow, error: updErr } = await supabase
      .from("document_ingestions")
      .update({
        status: "ready_for_review",
        ai_model: aiModelUsed,
        detected_type: detectedType,
        detected_family: spec.family,
        ai_summary: payload.executive_summary || payload.ementa || null,
        extracted_payload: payload,
        similarity_matches: similarityMatches,
        error_message: geminiRes.ok ? null : geminiRes.error,
      })
      .eq("id", ingestionRow.id)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    const { data: signed } = await storageClient.storage
      .from("chamber-documents")
      .createSignedUrl(storagePath, 3600);

    return NextResponse.json({
      success: true,
      ingestion: updatedRow,
      signedUrl: signed?.signedUrl ?? null,
      duplicateWarning: existingDup
        ? `Este arquivo idêntico (mesmo SHA-256) já havia sido enviado anteriormente (${existingDup.file_name}).`
        : null,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao processar PDF enviado." },
      { status: 500 }
    );
  }
}
