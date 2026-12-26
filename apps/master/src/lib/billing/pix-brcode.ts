/**
 * Gerador oficial de Payload EMV PIX (Copia e Cola - Padrão Banco Central do Brasil)
 * com cálculo de CRC16-CCITT (0xFFFF, polinômio 0x1021) sem dependências externas.
 */

function stripDiacriticsUpper(input: string, maxLen: number): string {
  return (input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 .\-/]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
}

function formatTlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${id}${len}${value}`;
}

export function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function buildPixBrCodePayload(params: {
  pixKey: string;
  beneficiaryName: string;
  beneficiaryCity: string;
  amountCents: number;
  txid: string;
  description?: string | null;
}): string | null {
  const rawKey = (params.pixKey || "").trim();
  if (!rawKey) return null;
  const cleanKey =
    !rawKey.includes("@") && /^[\d.\-/\s()]+$/.test(rawKey)
      ? rawKey.replace(/\D/g, "")
      : rawKey;

  const merchantName = stripDiacriticsUpper(params.beneficiaryName || "GABINETE 360", 25) || "GABINETE 360";
  const merchantCity = stripDiacriticsUpper(params.beneficiaryCity || "BRASILIA", 15) || "BRASILIA";
  const cleanTxid =
    (params.txid || "")
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase()
      .slice(0, 25) || "***";

  const gui = formatTlv("00", "br.gov.bcb.pix");
  const keyField = formatTlv("01", cleanKey.slice(0, 77));
  const maxDescLen = Math.max(0, 99 - gui.length - keyField.length - 4);
  const cleanDesc =
    maxDescLen > 0 && params.description
      ? stripDiacriticsUpper(params.description, maxDescLen)
      : "";
  const descField = cleanDesc ? formatTlv("02", cleanDesc) : "";
  const mai = formatTlv("26", `${gui}${keyField}${descField}`);

  const amountStr = (Math.max(1, params.amountCents) / 100).toFixed(2);
  const additionalData = formatTlv("62", formatTlv("05", cleanTxid));

  const bodyWithoutCrc =
    formatTlv("00", "01") +
    formatTlv("01", "11") +
    mai +
    formatTlv("52", "0000") +
    formatTlv("53", "986") +
    formatTlv("54", amountStr) +
    formatTlv("58", "BR") +
    formatTlv("59", merchantName) +
    formatTlv("60", merchantCity) +
    additionalData +
    "6304";

  const crc = crc16Ccitt(bodyWithoutCrc);
  return `${bodyWithoutCrc}${crc}`;
}

export function formatCurrencyBrl(amountCents: number): string {
  return (Number(amountCents || 0) / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}
