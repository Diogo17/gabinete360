export type GeminiContentPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { mimeType: string; fileUri: string } };

export interface GeminiBaseOptions {
  systemPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "text/plain" | "application/json";
  timeoutMs?: number;
}

export interface GeminiCallOptions extends GeminiBaseOptions {
  userPrompt: string;
}

export interface GeminiMultimodalOptions extends GeminiBaseOptions {
  userPrompt: string;
  fileBuffer: Buffer;
  mimeType: string;
  fileName?: string;
}

export type GeminiTextResult =
  | { ok: true; text: string; model: string }
  | { ok: false; status: number; error: string };

const INLINE_MAX_BYTES = 18 * 1024 * 1024; // 18 MB inlineData safe limit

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

async function uploadToGeminiFilesApi(
  apiKey: string,
  buffer: Buffer,
  mimeType: string,
  displayName: string
): Promise<{ ok: true; fileUri: string } | { ok: false; status: number; error: string }> {
  try {
    const startRes = await fetch(
      `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: {
          "X-Goog-Upload-Protocol": "resumable",
          "X-Goog-Upload-Command": "start",
          "X-Goog-Upload-Header-Content-Length": String(buffer.byteLength),
          "X-Goog-Upload-Header-Content-Type": mimeType,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ file: { display_name: displayName } }),
      }
    );

    if (!startRes.ok) {
      return { ok: false, status: startRes.status, error: "Falha ao iniciar upload na Gemini Files API." };
    }

    const uploadUrl = startRes.headers.get("x-goog-upload-url");
    if (!uploadUrl) {
      return { ok: false, status: 502, error: "Upload URL ausente na resposta Gemini Files API." };
    }

    const uploadRes = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Length": String(buffer.byteLength),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: new Uint8Array(buffer),
    });

    if (!uploadRes.ok) {
      return { ok: false, status: uploadRes.status, error: "Falha ao enviar bytes do PDF para Gemini Files API." };
    }

    const uploadedJson = (await uploadRes.json()) as {
      file?: { name?: string; uri?: string; state?: string };
    };
    const fileName = uploadedJson.file?.name;
    let fileUri = uploadedJson.file?.uri;
    let state = uploadedJson.file?.state || "ACTIVE";

    if (fileName && state === "PROCESSING") {
      for (let attempt = 0; attempt < 8; attempt++) {
        await new Promise((r) => setTimeout(r, 1500));
        const poll = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`
        );
        if (!poll.ok) break;
        const pollJson = (await poll.json()) as { uri?: string; state?: string };
        if (pollJson.uri) fileUri = pollJson.uri;
        state = pollJson.state || "ACTIVE";
        if (state === "ACTIVE" || state === "FAILED") break;
      }
    }

    if (!fileUri || state === "FAILED") {
      return { ok: false, status: 502, error: "Gemini Files API não conseguiu processar o PDF enviado." };
    }
    return { ok: true, fileUri };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 504,
      error: err instanceof Error ? err.message : "Erro ao enviar arquivo à Gemini Files API.",
    };
  }
}

async function invokeGeminiGenerateContent(
  parts: GeminiContentPart[],
  options: GeminiBaseOptions
): Promise<GeminiTextResult> {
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
    new Set([primary, "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash"])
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
                parts,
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

export async function callGeminiText(options: GeminiCallOptions): Promise<GeminiTextResult> {
  return invokeGeminiGenerateContent([{ text: options.userPrompt }], options);
}

/**
 * Envia PDF ou imagem diretamente ao Gemini multimodal (`inlineData` até 18 MB ou Gemini Files API).
 */
export async function callGeminiMultimodal(
  options: GeminiMultimodalOptions
): Promise<GeminiTextResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "GEMINI_API_KEY não configurada no ambiente.",
    };
  }

  let filePart: GeminiContentPart;
  if (options.fileBuffer.byteLength <= INLINE_MAX_BYTES) {
    filePart = {
      inlineData: {
        mimeType: options.mimeType,
        data: options.fileBuffer.toString("base64"),
      },
    };
  } else {
    const up = await uploadToGeminiFilesApi(
      apiKey,
      options.fileBuffer,
      options.mimeType,
      options.fileName || "documento.pdf"
    );
    if (!up.ok) {
      return up;
    }
    filePart = {
      fileData: {
        mimeType: options.mimeType,
        fileUri: up.fileUri,
      },
    };
  }

  return invokeGeminiGenerateContent([filePart, { text: options.userPrompt }], {
    ...options,
    timeoutMs: options.timeoutMs ?? 55000,
  });
}
