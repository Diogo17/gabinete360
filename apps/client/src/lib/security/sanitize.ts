/**
 * Escapa caracteres HTML especiais antes de interpolação em templates HTML.
 */
export function escapeHtml(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

/**
 * Permite apenas URLs com protocolo http(s) (ou caminhos relativos simples opcionais iniciando com /).
 * Bloqueia esquemas perigosos como javascript:, data: e vbscript:.
 */
export function safeHttpUrl(
  value: string | null | undefined,
  options?: { allowRelative?: boolean }
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (options?.allowRelative && trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
