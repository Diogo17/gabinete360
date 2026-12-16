import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";
import { callGeminiText, extractJsonObject } from "@/lib/ai/gemini-client";
import { findRelevantJanuariaArticles } from "@/lib/legislative/presets/januaria-norm-articles";
import {
  resolveChamberNormScope,
  searchTenantLegalContextForAI,
} from "@/lib/legislative/tenant-norms";

export const maxDuration = 45;

const SpeechSchema = z.object({
  organizationId: z.string().uuid().optional(),
  topic: z.string().trim().min(4, "Informe o tema do pronunciamento.").max(2000),
  durationMinutes: z.union([z.literal(3), z.literal(5), z.literal(8)]).default(5),
  tone: z
    .enum(["firme_fiscalizador", "propositivo_tecnico", "emocionante_comunitario"])
    .default("propositivo_tecnico"),
  keyFacts: z.string().trim().max(1500).optional(),
  legislativeItemId: z.string().uuid().optional(),
});

interface SpeechResponsePayload {
  title: string;
  opening: string;
  bodySections: Array<{
    heading: string;
    spokenText: string;
    estimatedSeconds: number;
  }>;
  closing: string;
  keyNormCitations: string[];
  estimatedWords: number;
  durationMinutes: number;
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const rawBody = await req.json().catch(() => null);
    const parsed = SpeechSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos para gerar discurso.", details: parsed.error.flatten() },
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

    const rateLimit = await checkRateLimitAsync(`ia:speech:${orgId}:${user.id}`, {
      windowMs: 10 * 60 * 1000,
      maxRequests: 20,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Limite de gerações de discurso atingido. Aguarde alguns instantes." },
        { status: 429 }
      );
    }

    const [scope, profileRes, legItemRes] = await Promise.all([
      resolveChamberNormScope(supabase, orgId),
      supabase
        .from("parliamentary_profiles")
        .select("legislator_name, full_name, party, municipality, state, chamber_name")
        .eq("organization_id", orgId)
        .maybeSingle(),
      input.legislativeItemId
        ? supabase
            .from("legislative_items")
            .select("number, type, title, summary")
            .eq("id", input.legislativeItemId)
            .eq("organization_id", orgId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const profile = profileRes.data;
    const legislatorName = profile?.full_name || profile?.legislator_name || "Vereador(a)";
    const chamberName =
      profile?.chamber_name ||
      scope.chamberName ||
      `Câmara Municipal de ${profile?.municipality || scope.municipality}-${profile?.state || scope.state}`;
    const riLabel = scope.governanceConfig?.ri_citation_label || `Regimento Interno da ${chamberName}`;
    const lomLabel = scope.governanceConfig?.lom_citation_label || `Lei Orgânica de ${scope.municipality}`;

    const tenantLegalCtx = await searchTenantLegalContextForAI(supabase, {
      scope,
      topicsText: `${input.topic} ${input.keyFacts || ""}`,
      limit: 4,
    });

    const fallbackNorms =
      tenantLegalCtx.sources.length > 0
        ? tenantLegalCtx.sources.map((s) => ({ articleRef: s.label, summary: s.summary }))
        : scope.isJanuaria
          ? findRelevantJanuariaArticles(input.topic, "mocao", 4).map((n) => ({
              articleRef: n.articleRef,
              summary: n.summary,
            }))
          : [{ articleRef: `${lomLabel} / ${riLabel}`, summary: "Atribuições constitucionais de fiscalização e proposição parlamentar." }];

    const targetWords = input.durationMinutes * 130;

    const systemPrompt = [
      `Você é o Redator de Tribuna do mandato de ${legislatorName} na ${chamberName}.`,
      `Respeite estritamente o ${riLabel} e a ${lomLabel} para a duração da fala (${input.durationMinutes} minutos), decoro parlamentar e clareza oratória.`,
      "Escreva falas naturais para leitura em voz alta no Plenário: frases objetivas, ritmo oratório firme, respeito institucional, sem citações a leis de outros municípios e sem promessas fora da lei.",
      "Responda EXCLUSIVAMENTE em JSON válido no schema solicitado.",
    ].join("\n");

    const userPrompt = [
      `TEMA DO PRONUNCIAMENTO: ${input.topic}`,
      `TEMPO DA FALA: ${input.durationMinutes} minutos (~${targetWords} palavras)`,
      `TOM: ${input.tone}`,
      input.keyFacts ? `FATOS / BAIRROS / NÚMEROS REAIS: ${input.keyFacts}` : "",
      legItemRes.data
        ? `PROPOSIÇÃO VINCULADA: ${legItemRes.data.number} — ${legItemRes.data.title} (${legItemRes.data.summary})`
        : "",
      tenantLegalCtx.promptContext,
      "NORMAS DE REFERÊNCIA:",
      ...fallbackNorms.map((n) => `- ${n.articleRef}: ${n.summary}`),
      "",
      "Schema JSON esperado:",
      JSON.stringify(
        {
          title: "Título do pronunciamento",
          opening: "Saudação protocolar à Mesa Diretora, colegas Vereadores e cidadãos",
          bodySections: [
            {
              heading: "Bloco temático 1",
              spokenText: "Texto pronto para fala",
              estimatedSeconds: 90,
            },
          ],
          closing: "Encerramento contundente e pedido regimental de encaminhamento",
          keyNormCitations: [`${lomLabel}`, `${riLabel}`],
          estimatedWords: targetWords,
          durationMinutes: input.durationMinutes,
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
      temperature: 0.35,
      maxOutputTokens: 3000,
      responseMimeType: "application/json",
    });

    let generationMode: "gemini_ai" | "normative_fallback" = "gemini_ai";
    let payload: SpeechResponsePayload | null = null;

    if (aiRes.ok) {
      const json = extractJsonObject<Partial<SpeechResponsePayload>>(aiRes.text);
      if (json && Array.isArray(json.bodySections) && json.bodySections.length > 0) {
        payload = {
          title: (json.title || input.topic).trim(),
          opening:
            json.opening?.trim() ||
            `Senhor Presidente da ${chamberName}, nobres colegas Vereadores e cidadãos que acompanham esta sessão:`,
          bodySections: json.bodySections.map((s, idx) => ({
            heading: s?.heading || `Ponto ${idx + 1}`,
            spokenText: s?.spokenText || "",
            estimatedSeconds: Number(s?.estimatedSeconds || Math.round((input.durationMinutes * 60) / json.bodySections!.length)),
          })),
          closing:
            json.closing?.trim() ||
            "Peço o apoio dos nobres pares e registro nos anais desta Casa Legislativa. Muito obrigado!",
          keyNormCitations: Array.isArray(json.keyNormCitations)
            ? json.keyNormCitations
            : fallbackNorms.map((n) => n.articleRef),
          estimatedWords: Number(json.estimatedWords || targetWords),
          durationMinutes: input.durationMinutes,
        };
      }
    }

    if (!payload) {
      generationMode = "normative_fallback";
      const totalSeconds = input.durationMinutes * 60;
      payload = {
        title: `Pronunciamento de Tribuna: ${input.topic}`,
        opening: `Excelentíssimo Senhor Presidente da ${chamberName}, nobres colegas Vereadores, imprensa e cidadãos presentes e que nos acompanham à distância.`,
        bodySections: [
          {
            heading: "Contexto e Demanda da Comunidade",
            spokenText: `Trago hoje a esta Tribuna, no tempo regimental (${riLabel}), uma demanda concreta apresentada ao nosso gabinete: ${input.topic}.${
              input.keyFacts ? ` Destaco ainda: ${input.keyFacts}.` : ""
            }`,
            estimatedSeconds: Math.round(totalSeconds * 0.4),
          },
          {
            heading: "Fundamentação Legal e Fiscalização",
            spokenText: `A atuação desta Casa está respaldada pela legislação municipal (${
              fallbackNorms[0]?.articleRef || lomLabel
            }). Não se trata de favor administrativo, mas de respeito ao interesse público e aos prazos constitucionais e regimentais.`,
            estimatedSeconds: Math.round(totalSeconds * 0.4),
          },
        ],
        closing:
          "Solicito que a Mesa Diretora dê encaminhamento formal às providências propostas e que a população acompanhe cada etapa pelo Portal do Mandato. Muito obrigado, Senhor Presidente.",
        keyNormCitations: fallbackNorms.map((n) => n.articleRef),
        estimatedWords: targetWords,
        durationMinutes: input.durationMinutes,
      };
    }

    return NextResponse.json({
      success: true,
      organizationId: orgId,
      generationMode,
      model: aiRes.ok ? aiRes.model : "normative-engine",
      speech: payload,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao gerar discurso de tribuna." },
      { status: 500 }
    );
  }
}
