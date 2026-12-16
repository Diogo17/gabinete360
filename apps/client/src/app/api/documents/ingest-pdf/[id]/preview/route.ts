import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminSupabase(url, key);
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Identificador inválido." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { data: row } = await supabase
    .from("document_ingestions")
    .select("id, organization_id, storage_bucket, storage_path, file_name, mime_type")
    .eq("id", id)
    .maybeSingle();

  if (!row) {
    return NextResponse.json({ error: "Documento não encontrado ou sem permissão." }, { status: 404 });
  }

  const guard = await requireApiOrgModule({
    supabase,
    preferredOrgId: row.organization_id as string,
    moduleKey: "legislative",
  });
  if (!guard.ok) return guard.response;

  const storageClient = getAdminSupabase() ?? supabase;
  const { data: blob, error: dlErr } = await storageClient.storage
    .from(row.storage_bucket || "chamber-documents")
    .download(row.storage_path);

  if (dlErr || !blob) {
    return NextResponse.json(
      { error: dlErr?.message || "Falha ao baixar documento do Storage privado." },
      { status: 500 }
    );
  }

  const arrayBuffer = await blob.arrayBuffer();
  const safeName = String(row.file_name || "documento.pdf").replace(/["\r\n]/g, "");

  return new NextResponse(arrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": row.mime_type || "application/pdf",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
