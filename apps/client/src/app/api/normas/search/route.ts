import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const guard = await requireApiOrgModule({
      supabase,
      req,
      moduleKey: "legislative",
    });
    if (!guard.ok) return guard.response;

    const q = (req.nextUrl.searchParams.get("q") || "").trim();
    const normCode = (req.nextUrl.searchParams.get("normCode") || "").trim().toUpperCase();
    const onlyChanged = req.nextUrl.searchParams.get("onlyChanged") === "true";

    const { data: docs } = await supabase
      .from("norm_documents")
      .select("id, norm_code, title, norm_number, norm_year, last_consolidated_label")
      .eq("is_active", true);

    const docList = docs ?? [];
    const filteredDocIds =
      normCode && normCode !== "ALL"
        ? docList.filter((d) => d.norm_code === normCode).map((d) => d.id)
        : docList.map((d) => d.id);

    if (filteredDocIds.length === 0) {
      return NextResponse.json({ success: true, items: [] });
    }

    const docMap = new Map(docList.map((d) => [d.id, d]));

    let query = supabase
      .from("norm_nodes")
      .select(
        "id, norm_document_id, node_type, code_label, heading, path_breadcrumb, status, consolidated_markup, clean_text, last_change_date, last_change_norm, last_change_summary, sort_order"
      )
      .in("norm_document_id", filteredDocIds)
      .limit(35);

    if (onlyChanged) {
      query = query.neq("status", "vigente");
    }

    if (q.length > 0) {
      // Detecta consulta direta por número de artigo (ex.: "52", "art 52", "art. 125-A")
      const artNumMatch = q.match(/^(?:art\.?\s*)?(\d+[a-z\-º°]*)$/i);
      if (artNumMatch?.[1]) {
        const cleanNum = artNumMatch[1].replace(/[º°]/g, "");
        query = query
          .or(
            `code_label.ilike.%Art. ${cleanNum}%,code_label.ilike.%${cleanNum}%,clean_text.ilike.%${q}%`
          )
          .order("node_type", { ascending: true })
          .order("sort_order", { ascending: true });
      } else {
        query = query
          .or(
            `code_label.ilike.%${q}%,heading.ilike.%${q}%,path_breadcrumb.ilike.%${q}%,clean_text.ilike.%${q}%`
          )
          .order("sort_order", { ascending: true });
      }
    } else {
      query = query
        .in("node_type", ["titulo", "capitulo", "artigo"])
        .order("sort_order", { ascending: true });
    }

    const { data: nodes, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const normalizedQ = q.toLowerCase().replace(/^art\.?\s*/i, "");
    const ranked = (nodes ?? [])
      .map((n) => {
        const doc = docMap.get(n.norm_document_id);
        let score = 0;
        const codeLow = String(n.code_label || "").toLowerCase();
        if (normalizedQ && codeLow.includes(normalizedQ)) score += 10;
        if (n.node_type === "artigo") score += 4;
        if (String(n.heading || "").toLowerCase().includes(normalizedQ)) score += 2;
        return {
          ...n,
          norm_code: doc?.norm_code || "NORM",
          norm_title: doc?.title || "Norma Municipal",
          score,
        };
      })
      .sort((a, b) => b.score - a.score || a.sort_order - b.sort_order);

    return NextResponse.json({ success: true, items: ranked });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao consultar normas." },
      { status: 500 }
    );
  }
}
