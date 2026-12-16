function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis === "undefined" || !globalThis.crypto?.subtle) {
    throw new Error("Web Crypto Subtle API indisponível neste ambiente.");
  }
  return globalThis.crypto.subtle;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const digest = await subtle.digest("SHA-256", encoder.encode(`gabinete360-lgpd-cpf:${secret}`));
  return subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function hashCpfWithSecret(cpfDigits: string, secret: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const key = await subtle.importKey(
    "raw",
    encoder.encode(`gabinete360-cpf-hash:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await subtle.sign("HMAC", key, encoder.encode(cpfDigits));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function encryptCpfWithSecret(cpfDigits: string, secret: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const key = await deriveAesKey(secret);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(cpfDigits);
  const cipherBuffer = await subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded)
  );
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuffer))}`;
}

export async function decryptCpfWithSecret(payload: string, secret: string): Promise<string | null> {
  try {
    const [ivPart, cipherPart] = payload.split(".");
    if (!ivPart || !cipherPart) return null;
    const subtle = getSubtleCrypto();
    const key = await deriveAesKey(secret);
    const iv = fromBase64Url(ivPart);
    const cipherBytes = fromBase64Url(cipherPart);
    const plainBuffer = await subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(cipherBytes)
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    return null;
  }
}

export function normalizeCabinetSlug(input: string): string {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

export const DEFAULT_DEMAND_CATEGORIES = [
  {
    category_key: "infraestrutura",
    name: "Infraestrutura e Obras",
    description: "Pavimentação, iluminação pública, estradas vicinais e saneamento",
    icon: "construction",
    color: "#0284c7",
    sla_hours: 72,
    is_active: true,
  },
  {
    category_key: "saude",
    name: "Saúde e Saneamento",
    description: "UBS, medicamentos, agendamentos médicos e vigilância sanitária",
    icon: "heart-pulse",
    color: "#16a34a",
    sla_hours: 24,
    is_active: true,
  },
  {
    category_key: "educacao",
    name: "Educação e Cultura",
    description: "Escolas municipais, creches, transporte escolar e esporte",
    icon: "graduation-cap",
    color: "#ca8a04",
    sla_hours: 48,
    is_active: true,
  },
  {
    category_key: "seguranca",
    name: "Segurança e Trânsito",
    description: "Sinalização viária, patrulhamento e iluminação preventiva",
    icon: "shield",
    color: "#dc2626",
    sla_hours: 48,
    is_active: true,
  },
  {
    category_key: "assistencia",
    name: "Assistência Social",
    description: "CRAS, benefícios eventuais e proteção social",
    icon: "users",
    color: "#7c3aed",
    sla_hours: 48,
    is_active: true,
  },
  {
    category_key: "rural",
    name: "Desenvolvimento Rural",
    description: "Estradas rurais, poços artesianos e assistência ao produtor",
    icon: "sprout",
    color: "#15803d",
    sla_hours: 72,
    is_active: true,
  },
  {
    category_key: "outros",
    name: "Outros Assuntos",
    description: "Demandas administrativas e solicitações diversas",
    icon: "inbox",
    color: "#64748b",
    sla_hours: 72,
    is_active: true,
  },
] as const;
