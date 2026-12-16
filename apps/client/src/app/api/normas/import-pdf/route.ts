import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";
import { resolveChamberNormScope } from "@/lib/legislative/tenant-norms";
import {
  extractNormTextFromPdfWithGemini,
  parseStructuredNormText,
} from "@/lib/legislative/norm-pdf-parser";
import type { NormCode } from "@gabinete360/types";

const MAX_FILE_SIZE_BYTES = 45 * 1024 * 1024;
const ALLOWED_NORM_CODES = new Set<NormCode>(["LOM", "RI", "LEI", "LC", "RES", "DL", "OTHER"]);
const ALLOWED_MIMES = new Set(["application/pdf", "text/plain"]);

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

function formatDatePtBr(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const formData = await req.formData();

    const organizationId = String(formData.get("organizationId") || "").trim();
    const guard = await requireApiOrgModule({
      supabase,
      req,
      preferredOrgId: organizationId || undefined,
      moduleKey: "legislative",
    });
    if (!guard.ok) return guard.response;

    const rate = await checkRateLimitAsync(`normas:import:${guard.user.id}`, {
      windowMs: 60_000,
      maxRequests: 10,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Limite temporário de importação de normas atingido. Aguarde alguns segundos." },
        { status: 429 }
      );
    }

    const scope = await resolveChamberNormScope(supabase, guard.organizationId);
    if (!scope.targetOrgId) {
      return NextResponse.json({ error: "Câmara/Organização de destino não identificada." }, { status: 400 });
    }

    const { data: canWrite } = await supabase.rpc("can_write_norm_document", {
      p_org_id: scope.targetOrgId,
    });
    if (!canWrite) {
      return NextResponse.json(
        { error: "Apenas a Presidência, Secretaria Legislativa ou Procuradoria pode importar normas oficiais." },
        { status: 403 }
      );
    }

    const rawCode = String(formData.get("normCode") || "LOM").trim().toUpperCase() as NormCode;
    const normCode: NormCode = ALLOWED_NORM_CODES.has(rawCode) ? rawCode : "OTHER";
    const normNumber = String(formData.get("normNumber") || "1").trim().slice(0, 40) || "1";
    const normYearRaw = Number(formData.get("normYear") || new Date().getFullYear());
    const normYear = Number.isFinite(normYearRaw) && normYearRaw >= 1900 ? Math.trunc(normYearRaw) : new Date().getFullYear();
    const title = String(formData.get("title") || "").trim().slice(0, 240);
    const subtitle = String(formData.get("subtitle") || "").trim().slice(0, 240);
    const pubDateInput = String(formData.get("publicationDate") || "").trim();
    const pubDate = /^\d{4}-\d{2}-\d{2}$/.test(pubDateInput) ? pubDateInput : `${normYear}-01-01`;
    let extractedText = String(formData.get("rawText") || "").trim();

    if (title.length < 3) {
      return NextResponse.json(
        { error: "Informe o título oficial da norma (mínimo 3 caracteres)." },
        { status: 400 }
      );
    }

    const rawFile = formData.get("file");
    let sourceBucket: string | null = null;
    let sourcePath: string | null = null;
    let usedModel: string | null = null;
    const admin = getAdminSupabase();

    if (rawFile instanceof File && rawFile.size > 0) {
      if (rawFile.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json({ error: "O arquivo excede o limite de 45 MB." }, { status: 400 });
      }
      let mime = rawFile.type;
      if ((!mime || mime === "application/octet-stream") && rawFile.name.toLowerCase().endsWith(".pdf")) {
        mime = "application/pdf";
      }
      if ((!mime || mime === "application/octet-stream") && rawFile.name.toLowerCase().endsWith(".txt")) {
        mime = "text/plain";
      }
      if (!ALLOWED_MIMES.has(mime)) {
        return NextResponse.json(
          { error: `Formato não suportado (${mime}). Envie PDF oficial ou arquivo TXT.` },
          { status: 400 }
        );
      }

      const buf = Buffer.from(await rawFile.arrayBuffer());
      if (mime === "text/plain" && extractedText.length < 40) {
        extractedText = buf.toString("utf-8").trim();
      } else if (mime === "application/pdf") {
        // Arquiva PDF no bucket privado da Câmara quando admin disponível
        if (admin) {
          await admin.storage.createBucket("norm-source-pdfs", { public: false }).catch(() => null);
          const safePath = `${scope.targetOrgId}/${normCode.toLowerCase()}-${normYear}-${Date.now()}.pdf`;
          const { error: upErr } = await admin.storage
            .from("norm-source-pdfs")
            .upload(safePath, buf, { upsert: false, contentType: "application/pdf" });
          if (!upErr) {
            sourceBucket = "norm-source-pdfs";
            sourcePath = safePath;
          }
        }

        if (extractedText.length < 40) {
          const gemRes = await extractNormTextFromPdfWithGemini({
            fileBuffer: buf,
            fileName: rawFile.name,
            mimeType: mime,
            normCode,
            title,
            municipality: `${scope.municipality}/${scope.state}`,
          });
          if (!gemRes.ok) {
            return NextResponse.json(
              {
                error:
                  gemRes.error ||
                  "Não foi possível extrair o texto do PDF automaticamente. Cole o texto estruturado no campo opcional abaixo.",
              },
              { status: 422 }
            );
          }
          extractedText = gemRes.text;
          usedModel = gemRes.model;
        }
      }
    }

    if (extractedText.length < 20) {
      return NextResponse.json(
        { error: "Envie um arquivo PDF válido ou cole o texto estruturado da norma (mínimo 20 caracteres)." },
        { status: 400 }
      );
    }

    const drafts = parseStructuredNormText(extractedText, title);
    const dbClient = admin ?? supabase;

    const { data: doc, error: docErr } = await dbClient
      .from("norm_documents")
      .insert({
        organization_id: scope.targetOrgId,
        jurisdiction_key: scope.jurisdictionKey,
        norm_code: normCode,
        norm_number: normNumber,
        norm_year: normYear,
        title,
        subtitle: subtitle || `${scope.chamberName} (${scope.municipality}/${scope.state})`,
        publication_date: pubDate,
        last_consolidated_label: `Texto Base Importado (${formatDatePtBr(pubDate)})`,
        last_consolidated_at: pubDate,
        source_pdf_bucket: sourceBucket,
        source_pdf_path: sourcePath,
        is_active: true,
        created_by: guard.user.id,
      })
      .select("id")
      .single();

    if (docErr || !doc) {
      if (admin && sourceBucket && sourcePath) {
        await admin.storage.from(sourceBucket).remove([sourcePath]).catch(() => null);
      }
      return NextResponse.json(
        {
          error:
            docErr?.code === "23505"
              ? `Já existe uma norma ${normCode} nº ${normNumber}/${normYear} ativa nesta Câmara.`
              : docErr?.message || "Erro ao registrar norma importada.",
        },
        { status: docErr?.code === "23505" ? 409 : 500 }
      );
    }

    const insertedIds: string[] = [];
    for (const d of drafts) {
      const parentId = d.parentIndex !== null ? insertedIds[d.parentIndex] ?? null : null;
      const { data: nodeRow, error: nodeErr } = await dbClient
        .from("norm_nodes")
        .insert({
          norm_document_id: doc.id,
          parent_id: parentId,
          node_type: d.node_type,
          code_label: d.code_label,
          heading: d.heading,
          sort_order: d.sort_order,
          path_breadcrumb: d.path_breadcrumb,
          status: "vigente",
          consolidated_markup: d.clean_text,
          clean_text: d.clean_text,
        })
        .select("id")
        .single();

      if (nodeErr || !nodeRow) {
        return NextResponse.json(
          { error: nodeErr?.message || "Erro ao salvar estrutura de artigos." },
          { status: 500 }
        );
      }
      insertedIds.push(nodeRow.id as string);
    }

    const versionRows = drafts
      .map((d, idx) => ({ d, id: insertedIds[idx] }))
      .filter((x): x is { d: (typeof drafts)[number]; id: string } => Boolean(x.id) && x.d.node_type === "artigo")
      .map((x) => ({
        norm_node_id: x.id,
        version_order: 1,
        text_content: x.d.clean_text,
        change_kind: "original" as const,
        amending_norm_title: title,
        amending_article_ref: x.d.code_label,
        effective_date: pubDate,
        change_summary: usedModel
          ? `Texto original importado via PDF (${usedModel})`
          : "Texto original importado manualmente pela Câmara",
        created_by: guard.user.id,
      }));

    for (let i = 0; i < versionRows.length; i += 100) {
      await dbClient.from("norm_node_versions").insert(versionRows.slice(i, i + 100));
    }

    return NextResponse.json({
      success: true,
      documentId: doc.id,
      nodesCount: insertedIds.length,
      articlesCount: versionRows.length,
      storagePath: sourcePath,
      modelUsed: usedModel,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao importar norma." },
      { status: 500 }
    );
  }
}
