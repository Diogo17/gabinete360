import type { UserRole } from "@gabinete360/types";
import { getCurrentMembership } from "../auth/actions";
import { isOrganizationActive } from "../tenant/entitlements";

export type CabinetRole =
  | "parliamentarian"
  | "chief_of_staff"
  | "staff"
  | "owner"
  | "admin"
  | "advisor"
  | "assistant"
  | "attendant"
  | "intern"
  | "citizen"
  | "president"
  | "mesa_secretary"
  | "session_operator"
  | "councilor"
  | "councilor_advisor"
  | "legislative_clerk"
  | "legal_counsel";

const OWNER_PERMISSIONS = [
  "demands.create",
  "demands.edit",
  "demands.delete",
  "team.manage",
  "settings.edit",
  "reports.view",
  "agenda.create",
  "agenda.edit",
  "agenda.delete",
  "citizens.create",
  "citizens.edit",
  "citizens.delete",
  "legislative.manage",
  "inspections.manage",
  "chamber.command",
  "chamber.councilors.manage",
  "chamber.plenary.vote",
];

const ADMIN_PERMISSIONS = [
  "demands.create",
  "demands.edit",
  "demands.delete",
  "team.manage",
  "settings.edit",
  "reports.view",
  "agenda.create",
  "agenda.edit",
  "citizens.create",
  "citizens.edit",
  "legislative.manage",
  "inspections.manage",
  "chamber.councilors.manage",
  "chamber.plenary.control",
];

const ADVISOR_PERMISSIONS = [
  "demands.create",
  "demands.edit",
  "agenda.create",
  "citizens.create",
  "citizens.edit",
  "legislative.create",
  "inspections.create",
];

const CHAMBER_SECRETARY_PERMISSIONS = [
  "agenda.create",
  "agenda.edit",
  "legislative.manage",
  "chamber.councilors.manage",
  "chamber.plenary.control",
  "chamber.documents.dispatch",
];

export const ROLE_PERMISSIONS: Record<CabinetRole, string[]> = {
  parliamentarian: OWNER_PERMISSIONS,
  chief_of_staff: ADMIN_PERMISSIONS,
  staff: ADVISOR_PERMISSIONS,
  owner: OWNER_PERMISSIONS,
  admin: ADMIN_PERMISSIONS,
  advisor: ADVISOR_PERMISSIONS,
  assistant: [
    "demands.create",
    "citizens.create",
    "agenda.view",
  ],
  attendant: [
    "demands.create",
    "citizens.create",
  ],
  intern: [
    "demands.create",
    "citizens.view",
  ],
  citizen: [
    "participation.create",
  ],
  president: [
    ...OWNER_PERMISSIONS,
    "chamber.plenary.control",
    "chamber.documents.dispatch",
    "chamber.norms.consolidate",
  ],
  mesa_secretary: [
    ...CHAMBER_SECRETARY_PERMISSIONS,
    "chamber.plenary.vote",
  ],
  session_operator: CHAMBER_SECRETARY_PERMISSIONS,
  councilor: [
    ...ADVISOR_PERMISSIONS,
    "legislative.manage",
    "inspections.manage",
    "chamber.plenary.vote",
  ],
  councilor_advisor: [
    ...ADVISOR_PERMISSIONS,
    "chamber.plenary.view_support",
  ],
  legislative_clerk: [
    ...CHAMBER_SECRETARY_PERMISSIONS,
    "chamber.norms.consolidate",
  ],
  legal_counsel: [
    "legislative.create",
    "legislative.review",
    "chamber.norms.consolidate",
  ],
};

/**
 * Checks if a given role possesses a specific capability.
 */
export function hasPermission(role: CabinetRole | UserRole, permission: string): boolean {
  const perms = ROLE_PERMISSIONS[role as CabinetRole];
  return perms ? perms.includes(permission) : false;
}

/**
 * Enforces that caller has an active membership in the given organization.
 */
export async function requireMembership(organizationId: string) {
  const membership = await getCurrentMembership(organizationId);
  if (!membership || membership.status !== "active") {
    throw new Error(
      `UNAUTHORIZED_TENANT_ACCESS: Acesso não autorizado à organização ${organizationId}.`
    );
  }
  const orgActive = await isOrganizationActive(membership.organization_id);
  if (!orgActive.active) {
    throw new Error(
      `SUSPENDED_TENANT: A organização ${organizationId} encontra-se suspensa ou inativa (${orgActive.status}).`
    );
  }
  return membership;
}

/**
 * Enforces that caller holds one of the required roles in the organization.
 */
export async function requireRole(allowedRoles: UserRole[], organizationId?: string) {
  const membership = await getCurrentMembership(organizationId);
  if (!membership || membership.status !== "active") {
    throw new Error("UNAUTHORIZED_ACCESS: Sessão sem membership ativo.");
  }

  const orgActive = await isOrganizationActive(membership.organization_id);
  if (!orgActive.active) {
    throw new Error(
      `SUSPENDED_TENANT: Contrato ou organização suspensa (${orgActive.status}).`
    );
  }

  if (!allowedRoles.includes(membership.role as UserRole)) {
    throw new Error(
      `FORBIDDEN_ROLE: O papel '${membership.role}' não possui permissão para executar esta operação.`
    );
  }

  return membership;
}

/**
 * Wrapper to ensure server actions strictly operate on the tenant's scoped organizationId.
 */
export async function withTenantContext<T>(
  organizationId: string,
  allowedRoles: UserRole[] | null,
  action: (context: { organizationId: string; userId: string; role: UserRole }) => Promise<T>
): Promise<T> {
  const membership = allowedRoles
    ? await requireRole(allowedRoles, organizationId)
    : await requireMembership(organizationId);

  return action({
    organizationId: membership.organization_id,
    userId: membership.user_id,
    role: membership.role as UserRole,
  });
}
