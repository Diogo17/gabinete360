import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireApiOrgModule } from "@/lib/tenant/api-guard";

const WorkflowEventSchema = z.object({
  event: z.enum(["demand.created", "sla.breached", "document.signed"]),
  organizationId: z.string().uuid("organizationId inválido.").optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Workflow Engine: avalia eventos do gabinete e retorna ações sugeridas.
 * Ações críticas exigem confirmação humana explícita.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const body = await req.json();
    const parsed = WorkflowEventSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Evento inválido.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { event, organizationId, payload } = parsed.data;

    const guard = await requireApiOrgModule({
      supabase,
      req,
      preferredOrgId: organizationId,
      moduleKey: "demands",
    });
    if (!guard.ok) return guard.response;
    const membership = { organization_id: guard.organizationId };

    const rules: Record<
      "demand.created" | "sla.breached" | "document.signed",
      { action: string; requiresHumanApproval: boolean }
    > = {
      "demand.created": {
        action: "notify_triage_queue",
        requiresHumanApproval: false,
      },
      "sla.breached": {
        action: "escalate_to_chief_of_staff",
        requiresHumanApproval: true,
      },
      "document.signed": {
        action: "publish_verification_record",
        requiresHumanApproval: true,
      },
    };

    const matchedRule = rules[event];

    return NextResponse.json({
      success: true,
      organizationId: membership.organization_id,
      event,
      recommendedAction: matchedRule.action,
      requiresHumanApproval: matchedRule.requiresHumanApproval,
      evaluatedAt: new Date().toISOString(),
      payloadKeys: Object.keys(payload),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Erro ao avaliar workflow." },
      { status: 500 }
    );
  }
}
