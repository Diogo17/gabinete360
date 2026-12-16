export const LEADERSHIP_ROLE_SET = new Set([
  "parliamentarian",
  "chief_of_staff",
  "owner",
  "admin",
  "president",
]);

export const CHAMBER_OPERATIONAL_WRITE_ROLES = new Set([
  "president",
  "mesa_secretary",
  "legislative_clerk",
  "session_operator",
  "owner",
  "admin",
]);

export function isLeadershipRole(
  role?: string | null,
  isActivePresident?: boolean | null
): boolean {
  if (isActivePresident) return true;
  if (!role) return false;
  return LEADERSHIP_ROLE_SET.has(role);
}

export function isChamberOperationalWriter(
  role?: string | null,
  canManageChamber?: boolean | null
): boolean {
  if (canManageChamber) return true;
  if (!role) return false;
  return CHAMBER_OPERATIONAL_WRITE_ROLES.has(role);
}
