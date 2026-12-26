import { NextRequest, NextResponse } from "next/server";
import { createClient as createAdminSupabase } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  buildSessionReportPdf,
  formatSessionReportAsHtml,
  generateAndPersistSessionReport,
  type SessionOfficialReportPayload,
} from "@/lib/legislative/session-report";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createAdminSupabase(url, serviceKey);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: sessionId } = await context.params;
    if (!UUID_REGEX.test(sessionId)) {
      return NextResponse.json({ error: "Identificador de sessão inválido." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const admin = getAdminSupabase();
    if (!admin) {
      return NextResponse.json({ error: "Serviço administrativo indisponível." }, { status: 500 });
    }

    const { data: sessionRow } = await admin
      .from("plenary_sessions")
      .select("id, chamber_organization_id, session_number, session_year, final_report_json")
      .eq("id", sessionId)
      .maybeSingle();

    if (!sessionRow) {
      return NextResponse.json({ error: "Sessão plenária não encontrada." }, { status: 404 });
    }

    const chamberId = String(sessionRow.chamber_organization_id);
    const { data: canAccess } = await supabase.rpc("can_access_chamber_plenary", {
      p_chamber_org_id: chamberId,
      p_user_id: user.id,
    });

    if (!canAccess) {
      return NextResponse.json({ error: "Acesso negado a esta Câmara." }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const format = (searchParams.get("format") || "pdf").toLowerCase();
    const forceRegenerate = searchParams.get("regenerate") === "1";

    let report: SessionOfficialReportPayload | null = null;
    if (!forceRegenerate && sessionRow.final_report_json && (sessionRow.final_report_json as any).schemaVersion) {
      report = sessionRow.final_report_json as unknown as SessionOfficialReportPayload;
    } else {
      report = await generateAndPersistSessionReport(admin, sessionId, user.id);
    }

    if (!report) {
      return NextResponse.json({ error: "Não foi possível consolidar o relatório." }, { status: 500 });
    }

    const fileBase = `relatorio-sessao-${sessionRow.session_number}-${sessionRow.session_year}`;

    if (format === "json") {
      return new NextResponse(JSON.stringify(report, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${fileBase}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "html") {
      return new NextResponse(formatSessionReportAsHtml(report), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const { buffer, sha256 } = buildSessionReportPdf(report);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileBase}.pdf"`,
        "X-Report-Sha256": sha256,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao gerar relatório oficial." },
      { status: 500 }
    );
  }
}
