export interface GeminiCallOptions {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "text/plain" | "application/json";
  timeoutMs?: number;
}

export type GeminiTextResult =
  | { ok: true; text: string; model: string }
  | { ok: false; status: number; error: string };

export function extractGeminiResponseText(payload: unknown): string {
  const data = payload as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("\n")
    .trim();
}

export function extractJsonObject<T = Record<string, unknown>>(rawText: string): T | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function callGeminiText(options: GeminiCallOptions): Promise<GeminiTextResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "GEMINI_API_KEY não configurada no ambiente.",
    };
  }

  const primary = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const candidates = Array.from(
    new Set([primary, "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.5-flash"])
  );

  let lastStatus = 502;
  let lastMessage = "Não foi possível obter resposta do modelo Gemini.";

  for (const model of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 28000);
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: options.systemPrompt }],
            },
            contents: [
              {
                role: "user",
                parts: [{ text: options.userPrompt }],
              },
            ],
            generationConfig: {
              temperature: options.temperature ?? 0.25,
              maxOutputTokens: options.maxOutputTokens ?? 4096,
              ...(options.responseMimeType
                ? { responseMimeType: options.responseMimeType }
                : {}),
            },
          }),
        }
      );

      if (response.ok) {
        const json = await response.json();
        const text = extractGeminiResponseText(json);
        if (text) {
          return { ok: true, text, model };
        }
        lastStatus = 502;
        lastMessage = "O modelo retornou resposta vazia.";
        continue;
      }

      lastStatus = response.status;
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          status: response.status,
          error: "Chave de API sem permissão para acessar o serviço Gemini. Verifique GEMINI_API_KEY.",
        };
      }
      if (response.status === 404 || response.status === 429 || response.status >= 500) {
        continue;
      }
      const errBody = await response.text().catch(() => "");
      lastMessage = errBody.slice(0, 240) || `Falha HTTP ${response.status} ao consultar Gemini.`;
    } catch (err: unknown) {
      lastStatus = 504;
      lastMessage = err instanceof Error ? err.message : "Tempo esgotado na chamada Gemini.";
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: lastStatus, error: lastMessage };
}
