import { createClient } from "./client";

const PUBLIC_ASSETS_BUCKET = "cabinet-assets";

export type PrivateDocumentBucket =
  | "chamber-documents"
  | "norm-source-pdfs"
  | "plenary-dossiers"
  | "signed-artifacts";

const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

const ALLOWED_DOCUMENT_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/csv",
]);

function sanitizeExtension(fileName: string): string {
  const raw = (fileName.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  return raw || "bin";
}

export async function computeFileSha256(file: File | ArrayBuffer): Promise<string> {
  const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Faz upload de foto de perfil, anexo de demanda ou documento legislativo público
 * para o bucket `cabinet-assets` no Supabase Storage.
 */
export async function uploadCabinetAsset(
  file: File,
  organizationId: string,
  folder: "avatars" | "demands" | "legislative" = "avatars"
): Promise<{ success: boolean; url?: string; path?: string; error?: string }> {
  try {
    const supabase = createClient();
    const ext = sanitizeExtension(file.name);
    const filePath = `${organizationId}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from(PUBLIC_ASSETS_BUCKET)
      .upload(filePath, file, { upsert: true });

    if (uploadError) {
      return { success: false, error: uploadError.message };
    }

    const { data } = supabase.storage.from(PUBLIC_ASSETS_BUCKET).getPublicUrl(filePath);
    return { success: true, url: data.publicUrl, path: filePath };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao enviar arquivo." };
  }
}

/**
 * Faz upload de documentos oficiais, PDFs e anexos regimentais para buckets privados
 * com prefixo `<organizationId>/...`, retornando path, SHA-256 e URL assinada temporária.
 */
export async function uploadChamberDocument(
  file: File,
  organizationId: string,
  options?: {
    bucket?: PrivateDocumentBucket;
    folder?: string;
    expiresInSeconds?: number;
  }
): Promise<{
  success: boolean;
  bucket?: PrivateDocumentBucket;
  path?: string;
  sha256?: string;
  signedUrl?: string;
  sizeBytes?: number;
  mimeType?: string;
  error?: string;
}> {
  try {
    if (!organizationId) {
      return { success: false, error: "Organização obrigatória para upload no Storage." };
    }
    if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
      return { success: false, error: "Arquivo excede o limite máximo de 50 MB." };
    }
    if (file.type && !ALLOWED_DOCUMENT_MIMES.has(file.type)) {
      return {
        success: false,
        error: `Formato não permitido (${file.type}). Envie PDF, DOCX, CSV, TXT ou imagem.`,
      };
    }

    const bucket: PrivateDocumentBucket = options?.bucket ?? "chamber-documents";
    const folder = (options?.folder || "uploads").replace(/[^a-zA-Z0-9/_-]/g, "");
    const year = new Date().getFullYear();
    const ext = sanitizeExtension(file.name);
    const filePath = `${organizationId}/${folder}/${year}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}.${ext}`;

    const sha256 = await computeFileSha256(file);
    const supabase = createClient();

    const { error: uploadError } = await supabase.storage.from(bucket).upload(filePath, file, {
      upsert: false,
      contentType: file.type || "application/octet-stream",
    });

    if (uploadError) {
      return { success: false, error: uploadError.message };
    }

    const { data: signedData } = await supabase.storage
      .from(bucket)
      .createSignedUrl(filePath, options?.expiresInSeconds ?? 3600);

    return {
      success: true,
      bucket,
      path: filePath,
      sha256,
      signedUrl: signedData?.signedUrl,
      sizeBytes: file.size,
      mimeType: file.type || "application/octet-stream",
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao enviar documento para o Storage." };
  }
}

/**
 * Gera URL assinada temporária para leitura de documento em bucket privado.
 */
export async function getSignedDocumentUrl(
  bucket: PrivateDocumentBucket,
  path: string,
  expiresInSeconds = 900
): Promise<{ success: boolean; signedUrl?: string; error?: string }> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(path, expiresInSeconds);
    if (error || !data?.signedUrl) {
      return { success: false, error: error?.message || "Não foi possível gerar link assinado." };
    }
    return { success: true, signedUrl: data.signedUrl };
  } catch (err: any) {
    return { success: false, error: err?.message || "Erro ao assinar URL do documento." };
  }
}
