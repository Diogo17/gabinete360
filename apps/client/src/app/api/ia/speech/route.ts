import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { isModuleEnabledForOrganization } from "@/lib/tenant/entitlements";
import { callGeminiText, extractJsonObject } from "@/lib/ai/gemini-client";
import { findRelevantJanuariaArticles } from "@/lib/legislative/presets/januaria-norm-articles";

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
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = SpeechSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos para gerar discurso.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const input = parsed.data;

    let membershipQuery = supabase
      .from("memberships")
      .select("organization_id, role, status")
      .eq("user_id", user.id)
      .eq("status", "active");

    if (input.organizationId) {
      membershipQuery = membershipQuery.eq("organization_id", input.organizationId);
    }

    const { data: membership } = await membershipQuery
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!membership) {
      return NextResponse.json(
        { error: "Vínculo ativo com o gabinete não encontrado." },
        { status: 403 }
      );
    }

    const orgId = membership.organization_id as string;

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

    const aiEnabled = await isModuleEnabledForOrganization(orgId, "assistive_ai");
    if (!aiEnabled) {
      return NextResponse.json(
        { error: "Módulo de IA Assistiva não habilitado para este gabinete." },
        { status: 403 }
      );
    }

    const [profileRes, legItemRes] = await Promise.all([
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
      `Câmara Municipal de ${profile?.municipality || "Januária"}-${profile?.state || "MG"}`;

    const norms = findRelevantJanuariaArticles(input.topic, "mocao", 4);
    const targetWords = input.durationMinutes * 130;

    const systemPrompt = [
      `Você é o Redator de Tribuna do mandato de ${legislatorName} na ${chamberName}.`,
      "No Regimento Interno de Januária (Art. 40 c/c Resolução nº 5/2022), o Vereador inscrito no Pequeno Expediente fala no Grande Expediente por 5 minutos prorrogáveis por mais 3 minutos (total máximo de 8 minutos).",
      "Escreva falas naturais para leitura em voz alta no Plenário: frases objetivas, ritmo oratório firme, respeito institucional (LOM Art. 3º), sem calúnias ou promessas fora da lei.",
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
      "NORMAS DE REFERÊNCIA:",
      ...norms.map((n) => `- ${n.articleRef}: ${n.summary}`),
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
          keyNormCitations: ["LOM Art. ...", "RI Art. 40"],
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
            : norms.map((n) => n.articleRef),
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
            spokenText: `Trago hoje a esta Tribuna, no tempo regimental do Grande Expediente (RI Art. 40), uma demanda concreta apresentada ao nosso gabinete: ${input.topic}.${
              input.keyFacts ? ` Destaco ainda: ${input.keyFacts}.` : ""
            }`,
            estimatedSeconds: Math.round(totalSeconds * 0.4),
          },
          {
            heading: "Fundamentação Legal e Fiscalização",
            spokenText: `A atuação desta Casa está respaldada pela Lei Orgânica Municipal (${
              norms[0]?.articleRef || "LOM Art. 15"
            }). Não se trata de favor administrativo, mas de respeito ao interesse público e aos prazos constitucionais e regimentais.`,
            estimatedSeconds: Math.round(totalSeconds * 0.4),
          },
        ],
        closing:
          "Solicito que a Mesa Diretora dê encaminhamento formal às providências propostas e que a população acompanhe cada etapa pelo Portal do Mandato. Muito obrigado, Senhor Presidente.",
        keyNormCitations: norms.map((n) => n.articleRef),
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
