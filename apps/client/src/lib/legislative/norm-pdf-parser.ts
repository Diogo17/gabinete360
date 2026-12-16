import type { NormNodeType } from "@gabinete360/types";
import { callGeminiMultimodal } from "../ai/gemini-client";

export interface ParsedNormNodeDraft {
  node_type: NormNodeType;
  code_label: string;
  heading: string;
  sort_order: number;
  path_breadcrumb: string;
  clean_text: string;
  parentIndex: number | null;
}

const HEADING_PATTERNS: Array<{ type: NormNodeType; regex: RegExp }> = [
  { type: "titulo", regex: /^(T[IÍ]TULO\s+[IVXLCDM0-9]+(?:\s*[-–:]\s*.*)?)$/i },
  { type: "capitulo", regex: /^(CAP[IÍ]TULO\s+[IVXLCDM0-9]+(?:\s*[-–:]\s*.*)?)$/i },
  { type: "subcapitulo", regex: /^(SUBCAP[IÍ]TULO\s+[IVXLCDM0-9]+(?:\s*[-–:]\s*.*)?)$/i },
  { type: "secao", regex: /^(SE[CÇ][AÃ]O\s+[IVXLCDM0-9]+(?:\s*[-–:]\s*.*)?)$/i },
  { type: "subsecao", regex: /^(SUBSE[CÇ][AÃ]O\s+[IVXLCDM0-9]+(?:\s*[-–:]\s*.*)?)$/i },
];

const ARTICLE_START_REGEX = /^(Art\.?\s*\d+[º°]?(?:-[A-Z0-9]+)?)\s*[-–.]?\s*(.*)$/i;

function levelRank(type: NormNodeType): number {
  switch (type) {
    case "titulo":
      return 1;
    case "capitulo":
      return 2;
    case "subcapitulo":
      return 3;
    case "secao":
      return 4;
    case "subsecao":
      return 5;
    case "artigo":
      return 6;
    default:
      return 7;
  }
}

function normalizeArticleCode(raw: string): string {
  const numMatch = raw.match(/(\d+[º°]?(?:-[A-Z0-9]+)?)/i);
  if (!numMatch) return raw.trim();
  const token = (numMatch[1] ?? "").replace("°", "º");
  return `Art. ${token.includes("º") || Number(token.replace(/\D/g, "")) > 9 ? token : `${token}º`}`.replace("ºº", "º");
}

/**
 * Quebra texto legal brasileiro (LOM / Regimento Interno / Lei Municipal) em nós hierárquicos
 * compatíveis com `public.norm_nodes` (`titulo` -> `capitulo` -> `secao` -> `artigo`),
 * preservando parágrafos, incisos e alíneas dentro do texto consolidado do respectivo artigo.
 */
export function parseStructuredNormText(rawText: string, fallbackDocTitle: string): ParsedNormNodeDraft[] {
  const lines = (rawText || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const nodes: ParsedNormNodeDraft[] = [];
  const stack: Array<{ index: number; type: NormNodeType; label: string }> = [];
  let activeArticleIdx: number | null = null;
  let sortOrder = 0;

  const pushNode = (
    node_type: NormNodeType,
    code_label: string,
    heading: string,
    clean_text: string
  ): number => {
    const rank = levelRank(node_type);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top || levelRank(top.type) < rank) break;
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1] ?? null : null;
    const breadcrumb = [...stack.map((s) => s.label), code_label].join(" > ");
    sortOrder += 10;

    const idx = nodes.length;
    nodes.push({
      node_type,
      code_label: code_label.slice(0, 120),
      heading: heading.slice(0, 220),
      sort_order: sortOrder,
      path_breadcrumb: breadcrumb,
      clean_text: clean_text.trim(),
      parentIndex: parent ? parent.index : null,
    });

    if (rank < 6) {
      stack.push({ index: idx, type: node_type, label: code_label.slice(0, 80) });
    }
    return idx;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    // 1. Verifica cabeçalho estrutural (Título, Capítulo, Seção...)
    const matchedHeading = HEADING_PATTERNS.find((h) => h.regex.test(line));
    if (matchedHeading) {
      activeArticleIdx = null;
      const splitParts = line.split(/\s*[-–:]\s*/);
      let codeLabel = (splitParts[0] ?? line).trim();
      let headingText = splitParts.slice(1).join(" — ").trim();

      // Se a linha seguinte não for outro cabeçalho nem artigo, absorve como subtítulo do bloco
      if (!headingText && i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        if (nextLine) {
          const nextIsStruct =
            HEADING_PATTERNS.some((h) => h.regex.test(nextLine)) || ARTICLE_START_REGEX.test(nextLine);
          if (!nextIsStruct && nextLine.length <= 160) {
            headingText = nextLine;
            i += 1;
          }
        }
      }

      if (!headingText) headingText = codeLabel;
      codeLabel = codeLabel.slice(0, 80);
      pushNode(matchedHeading.type, codeLabel, headingText, `${codeLabel} — ${headingText}`);
      continue;
    }

    // 2. Verifica início de artigo ("Art. 1º ...", "Art. 14 ...")
    const artMatch = line.match(ARTICLE_START_REGEX);
    if (artMatch) {
      const codeLabel = normalizeArticleCode(artMatch[1] ?? line);
      const rest = (artMatch[2] ?? "").trim();
      const fullLine = rest ? `${codeLabel}. ${rest}` : line;
      activeArticleIdx = pushNode(
        "artigo",
        codeLabel,
        rest.slice(0, 120) || codeLabel,
        fullLine
      );
      continue;
    }

    // 3. Continua acumulando parágrafos (§), incisos (I, II), alíneas (a, b) ou continuação no artigo ativo
    const actNode = activeArticleIdx !== null ? nodes[activeArticleIdx] : undefined;
    if (actNode) {
      actNode.clean_text = `${actNode.clean_text}\n${line}`;
    } else if (stack.length > 0) {
      const topRef = stack[stack.length - 1];
      const topNode = topRef ? nodes[topRef.index] : undefined;
      if (topNode) {
        topNode.clean_text = `${topNode.clean_text}\n${line}`;
      }
    }
  }

  // Fallback para textos sem numeração padrão de "Art."
  if (nodes.length === 0 && lines.length > 0) {
    const chunkSize = 1800;
    const joined = lines.join("\n");
    for (let offset = 0, part = 1; offset < joined.length; offset += chunkSize, part += 1) {
      const slice = joined.slice(offset, offset + chunkSize);
      nodes.push({
        node_type: part === 1 ? "titulo" : "artigo",
        code_label: part === 1 ? "Texto Integral" : `Trecho ${part}`,
        heading: part === 1 ? fallbackDocTitle : `Continuação — Trecho ${part}`,
        sort_order: part * 10,
        path_breadcrumb: part === 1 ? "Texto Integral" : `Texto Integral > Trecho ${part}`,
        clean_text: slice,
        parentIndex: part === 1 ? null : 0,
      });
    }
  }

  return nodes;
}

/**
 * Extrai texto estruturado de PDF oficial (Lei Orgânica / Regimento Interno) via Gemini multimodal,
 * preservando integralmente títulos, capítulos, seções e artigos existentes no PDF.
 */
export async function extractNormTextFromPdfWithGemini(opts: {
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  normCode: string;
  title: string;
  municipality: string;
}): Promise<{ ok: true; text: string; model: string } | { ok: false; error: string }> {
  const systemPrompt = `Você é um extrator fiel de textos normativos municipais brasileiros (Lei Orgânica Municipal, Regimento Interno, Leis e Resoluções).
Sua única tarefa é transcrever a estrutura legal presente no documento PDF/imagem enviado, mantendo rigorosamente a ordem e numeração original:
- Preserve TÍTULO, CAPÍTULO, SUBCAPÍTULO, SEÇÃO, SUBSEÇÃO em linhas próprias (ex: "TÍTULO I - DA ORGANIZAÇÃO MUNICIPAL").
- Preserve cada artigo iniciando exatamente com "Art. Xº" ou "Art. X" em linha própria, seguido do texto do caput e de seus parágrafos (§), incisos (I, II...) e alíneas (a, b...) nas linhas seguintes.
- NÃO resuma nem invente artigos que não existam no documento. Se o arquivo for muito extenso, transcreva os títulos/capítulos principais e o maior volume possível de artigos literais em português claro, sem markdown, sem blocos de código e sem comentários introdutórios.`;

  const res = await callGeminiMultimodal({
    systemPrompt,
    userPrompt: `Extraia o texto normativo estruturado de "${opts.title}" (${opts.normCode}) pertencente a ${opts.municipality}. Arquivo: ${opts.fileName}.`,
    fileBuffer: opts.fileBuffer,
    mimeType: opts.mimeType,
    fileName: opts.fileName,
    temperature: 0.1,
    maxOutputTokens: 8192,
    timeoutMs: 90_000,
  });

  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const cleaned = res.text.trim();
  if (cleaned.length < 40) {
    return { ok: false, error: "Não foi possível extrair texto normativo suficiente do arquivo enviado." };
  }
  return { ok: true, text: cleaned, model: res.model };
}
