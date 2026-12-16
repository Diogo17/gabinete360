import crypto from "crypto";

function toWinAnsiSafe(text: string): string {
  // Normaliza caracteres fora do intervalo Latin-1 mantendo acentuação portuguesa básica do WinAnsi
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, " ");
}

function escapePdfString(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapLine(line: string, maxCols = 86): string[] {
  const clean = line.trimEnd();
  if (clean.length <= maxCols) return [clean];
  const words = clean.split(/\s+/);
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxCols) {
      cur += ` ${w}`;
    } else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Gera um PDF 1.4 legítimo em memória (UTF-8 -> WinAnsiEncoding) pronto para
 * arquivamento privado nos buckets `signed-artifacts` e `plenary-dossiers`.
 */
export function buildOfficialPdfBuffer(params: {
  institutionName: string;
  documentTitle: string;
  subtitle?: string;
  bodyText: string;
  verificationCode?: string;
  documentHash?: string;
  timestampIso?: string;
}): { buffer: Buffer; sha256: string } {
  const safeBody = toWinAnsiSafe(params.bodyText);
  const wrappedLines: string[] = [];

  wrappedLines.push(toWinAnsiSafe(params.institutionName.toUpperCase()));
  wrappedLines.push(toWinAnsiSafe(params.documentTitle));
  if (params.subtitle) wrappedLines.push(toWinAnsiSafe(params.subtitle));
  wrappedLines.push("--------------------------------------------------------------------------------------");

  for (const rawLine of safeBody.split("\n")) {
    if (!rawLine.trim()) {
      wrappedLines.push("");
    } else {
      wrappedLines.push(...wrapLine(rawLine, 84));
    }
  }

  if (params.verificationCode || params.documentHash) {
    wrappedLines.push("");
    wrappedLines.push("--------------------------------------------------------------------------------------");
    wrappedLines.push("SELO DE INTEGRIDADE E ASSINATURA ELETRONICA (GABINETE 360)");
    if (params.verificationCode) {
      wrappedLines.push(`Codigo de Validacao Publica (/validar-assinatura): ${params.verificationCode}`);
    }
    if (params.documentHash) {
      wrappedLines.push(`SHA-256 do Conteudo: ${params.documentHash}`);
    }
    if (params.timestampIso) {
      wrappedLines.push(`Emitido em: ${params.timestampIso}`);
    }
  }

  const linesPerPage = 46;
  const pages: string[][] = [];
  for (let i = 0; i < wrappedLines.length; i += linesPerPage) {
    pages.push(wrappedLines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([""]);

  // Monta objetos PDF
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font Helvetica, depois par Page + Stream para cada página
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  const pageObjIds: number[] = [];
  const startPageObjId = 4;
  pages.forEach((_, idx) => {
    pageObjIds.push(startPageObjId + idx * 2);
  });

  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj\n`
  );
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n"
  );

  pages.forEach((pageLines, idx) => {
    const pageObjId = startPageObjId + idx * 2;
    const contentObjId = pageObjId + 1;

    const streamOps: string[] = ["BT", "/F1 10 Tf", "50 785 Td", "14 TL"];
    pageLines.forEach((line, li) => {
      const encoded = escapePdfString(line);
      if (li === 0) {
        streamOps.push(`(${encoded}) Tj`);
      } else {
        streamOps.push(`T* (${encoded}) Tj`);
      }
    });
    streamOps.push(`T* (Pagina ${idx + 1} de ${pages.length}) Tj`, "ET");
    const streamData = streamOps.join("\n");
    const streamByteLen = Buffer.byteLength(streamData, "latin1");

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamData}\nendstream\nendobj\n`
    );
  });

  let pdfStr = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdfStr, "latin1"));
    pdfStr += obj;
  }

  const xrefStart = Buffer.byteLength(pdfStr, "latin1");
  pdfStr += `xref\n0 ${objects.length + 1}\n`;
  pdfStr += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdfStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdfStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const buffer = Buffer.from(pdfStr, "latin1");
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return { buffer, sha256 };
}
