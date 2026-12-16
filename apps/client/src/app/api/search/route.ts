import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";
import { getOrganizationEntitlements } from "@/lib/tenant/entitlements";

const SearchQuerySchema = z.object({
  q: z.string().trim().min(2, "Termo de busca deve ter ao menos 2 caracteres.").max(120),
  organizationId: z.string().uuid("organizationId inválido.").optional(),
});

/**
 * Busca Global permission-aware com isolamento estrito por organization_id.
 */
export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const parsed = SearchQuerySchema.safeParse({
      q: req.nextUrl.searchParams.get("q") ?? "",
      organizationId: req.nextUrl.searchParams.get("organizationId") || undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { q, organizationId } = parsed.data;

    const guard = await requireApiOrgModule({
      supabase,
      req,
      preferredOrgId: organizationId,
    });
    if (!guard.ok) return guard.response;

    const orgId = guard.organizationId;
    const entitlements = await getOrganizationEntitlements(orgId);
    const hasMod = (k: string) => !entitlements.configured || entitlements.enabledModules.includes(k);
    const pattern = `%${q}%`;

    const [{ data: demands }, { data: citizens }, { data: legislative }] = await Promise.all([
      hasMod("demands")
        ? supabase
            .from("demands")
            .select("id, title, protocol, status, priority")
            .eq("organization_id", orgId)
            .ilike("title", pattern)
            .limit(10)
        : Promise.resolve({ data: [] as any[] }),
      hasMod("crm")
        ? supabase
            .from("citizens")
            .select("id, name, neighborhood, phone")
            .eq("organization_id", orgId)
            .ilike("name", pattern)
            .limit(10)
        : Promise.resolve({ data: [] as any[] }),
      hasMod("legislative")
        ? supabase
            .from("legislative_items")
            .select("id, type, number, title, status")
            .eq("organization_id", orgId)
            .ilike("title", pattern)
            .limit(10)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    return NextResponse.json({
      success: true,
      query: q,
      organizationId: orgId,
      results: {
        demands: demands ?? [],
        citizens: citizens ?? [],
        legislative: legislative ?? [],
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao executar busca global." },
      { status: 500 }
    );
  }
}
