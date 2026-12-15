import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";

const MeetingSchema = z.object({
  organizationId: z.string().uuid("organizationId inválido.").optional(),
  title: z.string().trim().min(3).max(200),
  notes: z.string().trim().min(10).max(12000),
});

/**
 * Meeting Assistant: gera resumo, decisões e ata preliminar a partir das notas da reunião.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = await req.json();
    const parsed = MeetingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { organizationId, title, notes } = parsed.data;

    let membershipQuery = supabase
      .from("memberships")
      .select("organization_id")
      .eq("user_id", user.id)
      .eq("status", "active");

    if (organizationId) {
      membershipQuery = membershipQuery.eq("organization_id", organizationId);
    }

    const { data: membership } = await membershipQuery.limit(1).maybeSingle();

    if (!membership) {
      return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
    }

    const rateLimit = await checkRateLimitAsync(`ia:meeting:${membership.organization_id}:${user.id}`, {
      windowMs: 60 * 1000,
      maxRequests: 15,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Limite de requisições do Meeting Assistant atingido. Aguarde alguns segundos." },
        { status: 429 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY não configurada no ambiente." },
        { status: 500 }
      );
    }

    const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const modelCandidates = Array.from(
      new Set([
        primaryModel,
        "gemini-3.5-flash-lite",
        "gemini-4-hydrogen",
        "gemini-3.5-flash",
      ])
    );

    let aiJson: any = null;
    let lastStatus = 502;
    for (const model of modelCandidates) {
      const aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text: "Você é o Meeting Assistant do Gabinete Digital 360°. Gere uma ata preliminar objetiva com: 1) Resumo, 2) Decisões, 3) Próximos passos e responsáveis.",
                },
              ],
            },
            contents: [{ role: "user", parts: [{ text: `Título: ${title}\n\nNotas:\n${notes}` }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 900 },
          }),
        }
      );
      lastStatus = aiRes.status;
      if (aiRes.ok) {
        aiJson = await aiRes.json();
        break;
      }
      if (![404, 429, 500, 502, 503, 504].includes(aiRes.status)) {
        break;
      }
    }

    if (!aiJson) {
      return NextResponse.json(
        { error: `Falha ao gerar ata preliminar no provedor de IA (HTTP ${lastStatus}).` },
        { status: 502 }
      );
    }

    const draftMinutes = aiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";

    return NextResponse.json({
      success: true,
      organizationId: membership.organization_id,
      title,
      draftMinutes,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao processar Meeting Assistant." },
      { status: 500 }
    );
  }
}
