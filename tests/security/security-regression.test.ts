import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

function read(relPath: string): string {
  return fs.readFileSync(path.join(root, relPath), "utf8");
}

// SEC-001: Master middleware must not allow cookie-only auth bypass
const masterMiddleware = read("apps/master/src/middleware.ts");
assert.equal(
  masterMiddleware.includes('request.cookies.get("master_admin_auth")'),
  false,
  "SEC-001 regression: master_admin_auth cookie bypass detected"
);
assert.equal(
  masterMiddleware.includes("getAuthenticatorAssuranceLevel"),
  true,
  "SEC-001 regression: AAL2 MFA check missing in master middleware"
);

// SEC-002: Legacy WhatsApp webhook and Evolution gateway routes must remain removed/decommissioned
assert.equal(
  fs.existsSync(path.join(root, "apps/client/src/app/api/whatsapp/webhook/route.ts")) ||
    fs.existsSync(path.join(root, "apps/client/src/app/api/whatsapp/instance/route.ts")) ||
    fs.existsSync(path.join(root, "apps/client/src/app/api/whatsapp/send/route.ts")) ||
    fs.existsSync(path.join(root, "apps/client/src/lib/whatsapp/client.ts")),
  false,
  "SEC-002 regression: legacy WhatsApp webhook/Evolution client files should remain removed"
);

// SEC-003: Public intake must not use hardcoded fallback organization_id
const publicIntake = read("apps/client/src/app/api/public/intake/route.ts");
assert.equal(
  publicIntake.includes("a0000000-0000-0000-0000-000000000001"),
  false,
  "SEC-003 regression: hardcoded organization_id fallback detected"
);

const apiGuard = read("apps/client/src/lib/tenant/api-guard.ts");
const rbacRoles = read("apps/client/src/lib/rbac/roles.ts");
assert.equal(
  apiGuard.includes('.from("memberships")') &&
    apiGuard.includes("gabinete360_org_id") &&
    apiGuard.includes("requireModuleEnabled") &&
    apiGuard.includes("isOrganizationActive") &&
    apiGuard.includes("isLeadershipRole") &&
    rbacRoles.includes('"parliamentarian"') &&
    rbacRoles.includes('"chief_of_staff"') &&
    rbacRoles.includes('"president"'),
  true,
  "SEC-API-GUARD regression: shared requireApiOrgModule must enforce active org, memberships, module entitlements, and leadership roles"
);

// SEC-004: Signature request must enforce legislative org membership guard and persist to signature_requests
const signatureRequest = read("apps/client/src/app/api/signature/request/route.ts");
assert.equal(
  signatureRequest.includes("requireApiOrgModule") && signatureRequest.includes("'legislative'"),
  true,
  "SEC-004 regression: membership/legislative guard missing in /api/signature/request"
);
assert.equal(
  signatureRequest.includes("signature_requests"),
  true,
  "SEC-004 regression: persistence to signature_requests missing"
);

// SEC-005: IA assist must check assistive_ai guard on ALL actions (no daily_summary bypass)
const iaAssist = read("apps/client/src/app/api/ia/assist/route.ts");
assert.equal(
  iaAssist.includes("requireApiOrgModule") &&
    iaAssist.includes('"assistive_ai"') &&
    !iaAssist.includes('action !== "daily_summary"'),
  true,
  "SEC-005 regression: strict assistive_ai guard missing or bypassed in /api/ia/assist"
);

// SEC-006: IA caption must check memberships & assistive_ai guard
const iaCaption = read("apps/client/src/app/api/ia/caption/route.ts");
assert.equal(
  iaCaption.includes("requireApiOrgModule") && iaCaption.includes('"assistive_ai"'),
  true,
  "SEC-006 regression: membership/module check missing in /api/ia/caption"
);

// SEC-007: Next.js security headers (CSP, X-Frame-Options, HSTS, nosniff) in client and master
for (const cfgPath of ["apps/client/next.config.ts", "apps/master/next.config.ts"]) {
  const cfg = read(cfgPath);
  for (const header of [
    "Content-Security-Policy",
    "X-Frame-Options",
    "Strict-Transport-Security",
    "X-Content-Type-Options",
  ]) {
    assert.equal(
      cfg.includes(header),
      true,
      `SEC-007 regression: security header ${header} missing in ${cfgPath}`
    );
  }
}

// SEC-008: Rate limiting enforced across public, IA, and signature endpoints (with Upstash support)
const rateLimitLib = read("apps/client/src/lib/rate-limit.ts");
assert.equal(
  rateLimitLib.includes("@upstash/ratelimit"),
  true,
  "SEC-008 regression: @upstash/ratelimit integration missing in rate-limit.ts"
);
for (const routePath of [
  "apps/client/src/app/api/public/intake/route.ts",
  "apps/client/src/app/api/ia/assist/route.ts",
  "apps/client/src/app/api/ia/caption/route.ts",
  "apps/client/src/app/api/ia/meeting/route.ts",
  "apps/client/src/app/api/ia/briefing/route.ts",
  "apps/client/src/app/api/ia/generate-document/route.ts",
  "apps/client/src/app/api/ia/speech/route.ts",
  "apps/client/src/app/api/signature/request/route.ts",
  "apps/client/src/app/api/signature/verify/route.ts",
]) {
  const routeSrc = read(routePath);
  assert.equal(
    routeSrc.includes("checkRateLimitAsync"),
    true,
    `SEC-008 regression: checkRateLimitAsync missing in ${routePath}`
  );
}

// SEC-009: OpenTelemetry instrumentation registered in both apps
for (const instrPath of ["apps/client/src/instrumentation.ts", "apps/master/src/instrumentation.ts"]) {
  const instr = read(instrPath);
  assert.equal(
    instr.includes("registerOTel"),
    true,
    `SEC-009 regression: registerOTel missing in ${instrPath}`
  );
}

// SEC-010: LGPD Art. 18 endpoint must isolate by organization_id and require leadership for anonymization
const lgpdRoute = read("apps/client/src/app/api/lgpd/citizen-rights/route.ts");
assert.equal(
  lgpdRoute.includes("requireApiOrgModule") &&
    lgpdRoute.includes('"crm"') &&
    lgpdRoute.includes("organization_id") &&
    lgpdRoute.includes("requireLeadership: true"),
  true,
  "SEC-010 regression: tenant isolation or leadership guard missing in /api/lgpd/citizen-rights"
);

// SEC-011: No hardcoded Supabase fallback credentials or Evolution tokens in app code
for (const srcPath of [
  "apps/client/src/lib/supabase/middleware.ts",
  "apps/master/src/lib/supabase/middleware.ts",
]) {
  const src = read(srcPath);
  assert.equal(
    src.includes("gab360_global_tok3n_2026_prod") ||
      src.includes("sb_publishable_ftto26963Xzb") ||
      src.includes("efughosfkbirbjaqwyya.supabase.co"),
    false,
    `SEC-011 regression: hardcoded fallback credential found in ${srcPath}`
  );
}

// SEC-012: Master Control Plane must query active platform_admins via auth_user_id + status (not user_id/is_active)
const masterAdminHelper = read("apps/master/src/lib/auth/master-admin.ts");
assert.equal(
  masterAdminHelper.includes('.eq("auth_user_id"') &&
    masterAdminHelper.includes('.eq("status", "active")'),
  true,
  "SEC-012 regression: master-admin helper must query auth_user_id and status='active'"
);
for (const masterFile of [
  "apps/master/src/middleware.ts",
  "apps/master/src/lib/actions/connections.ts",
  "apps/master/src/app/api/command-center/health/route.ts",
  "apps/master/src/lib/actions/profile.ts",
]) {
  const src = read(masterFile);
  assert.equal(
    src.includes("findActiveMasterAdmin") || src.includes("getMasterCommandCenterMetrics"),
    true,
    `SEC-012 regression: ${masterFile} must enforce findActiveMasterAdmin check`
  );
  assert.equal(
    src.includes('.eq("user_id"') || src.includes('.eq("is_active"'),
    false,
    `SEC-012 regression: broken platform_admins column filter found in ${masterFile}`
  );
}

// SEC-013: HTML print export and public URLs must escape HTML and validate http(s) schemes
const exportLib = read("apps/client/src/lib/legislative/export.ts");
assert.equal(
  exportLib.includes("escapeHtml") && exportLib.includes("safeHttpUrl"),
  true,
  "SEC-013 regression: escapeHtml/safeHttpUrl missing in legislative/export.ts"
);
for (const portalFile of [
  "apps/client/src/components/public-portal-view.tsx",
  "apps/client/src/components/public-legislative-catalog.tsx",
  "apps/client/src/app/legislativo/page.tsx",
]) {
  assert.equal(
    read(portalFile).includes("safeHttpUrl"),
    true,
    `SEC-013 regression: safeHttpUrl missing in ${portalFile}`
  );
}

// SEC-014: Cabinet management server actions must validate org membership and role
const cabinetMgmt = read("apps/client/src/lib/actions/cabinet-management.ts");
assert.equal(
  cabinetMgmt.includes("requireOrgMembership") && cabinetMgmt.includes("ADMIN_ROLES"),
  true,
  "SEC-014 regression: requireOrgMembership/ADMIN_ROLES missing in cabinet-management.ts"
);

// SEC-015: Demands server actions and RPC must use demand_events.note (never notes)
const demandsAction = read("apps/client/src/lib/actions/demands.ts");
assert.equal(
  demandsAction.includes("notes:"),
  false,
  "SEC-015 regression: invalid demand_events.notes property in demands.ts"
);
const rpcFixSql = read("supabase/operational-plane/migrations/009_security_rls_and_rpc_fixes.sql");
assert.equal(
  rpcFixSql.includes("register_demand_transactional") &&
    rpcFixSql.includes("signature_verification_codes_tenant_isolation"),
  true,
  "SEC-015 regression: 009_security_rls_and_rpc_fixes.sql missing expected RPC or RLS fix"
);

// SEC-016: Assinatura 360° request/sign/verify routes must enforce membership, version freezing, tamper guard and expiration checks
assert.equal(
  signatureRequest.includes("document_versions") &&
    signatureRequest.includes("signing_mode") &&
    signatureRequest.includes("signature_participants"),
  true,
  "SEC-016 regression: signature/request must freeze document_versions and persist participants"
);
const signatureSign = read("apps/client/src/app/api/signature/sign/route.ts");
assert.equal(
  signatureSign.includes('.from("memberships")') || signatureSign.includes(".from('memberships')"),
  true,
  "SEC-016 regression: membership check missing in /api/signature/sign"
);
assert.equal(
  signatureSign.includes("checkRateLimitAsync") &&
    signatureSign.includes("integrity_invalid") &&
    signatureSign.includes("signature_verification_codes"),
  true,
  "SEC-016 regression: /api/signature/sign missing rate-limit, integrity guard or verification code issuance"
);
const signatureVerify = read("apps/client/src/app/api/signature/verify/route.ts");
assert.equal(
  signatureVerify.includes("revoked_at") &&
    signatureVerify.includes("expires_at") &&
    signatureVerify.includes("privacy_mode"),
  true,
  "SEC-016 regression: /api/signature/verify must enforce revoked_at, expires_at, and privacy_mode"
);

// SEC-017: Segregated whistleblower vault (/api/reports, /api/reports/[id]/access) & briefing enum fix
const reportsRoute = read("apps/client/src/app/api/reports/route.ts");
assert.equal(
  reportsRoute.includes("requireApiOrgModule") &&
    reportsRoute.includes('"reports_vault"') &&
    reportsRoute.includes("isLeadership") &&
    reportsRoute.includes('intakeMode === "identified"') &&
    reportsRoute.includes("unlocked_payload"),
  true,
  "SEC-017 regression: /api/reports must enforce memberships, reports_vault module, leadership RBAC, and anonymous PII protection"
);
const reportsAccessRoute = read("apps/client/src/app/api/reports/[id]/access/route.ts");
assert.equal(
  reportsAccessRoute.includes("requireApiOrgModule") &&
    reportsAccessRoute.includes('"reports_vault"') &&
    reportsAccessRoute.includes("requireLeadership: true") &&
    reportsAccessRoute.includes("report_access_grants") &&
    reportsAccessRoute.includes("revoked_at") &&
    reportsAccessRoute.includes('.from("reports")'),
  true,
  "SEC-017 regression: /api/reports/[id]/access must enforce leadership RBAC, reports_vault module, audit grants, RLS check, and revocation"
);
const iaBriefingRoute = read("apps/client/src/app/api/ia/briefing/route.ts");
assert.equal(
  iaBriefingRoute.includes('"pending"'),
  false,
  "SEC-017 regression: /api/ia/briefing must not query invalid demand status 'pending'"
);
assert.equal(
  iaBriefingRoute.includes('"received"') && iaBriefingRoute.includes('"triage"'),
  true,
  "SEC-017 regression: /api/ia/briefing must query valid demand statuses"
);

// SEC-018: No mock fallback in /api/ia/caption, team/self-lockout guards & migration 010 RLS
assert.equal(
  iaCaption.includes("mock: true"),
  false,
  "SEC-018 regression: /api/ia/caption must fail explicitly instead of returning mock: true"
);
const iaMeeting = read("apps/client/src/app/api/ia/meeting/route.ts");
assert.equal(
  iaMeeting.includes("GEMINI_API_KEY") && iaMeeting.includes("status: 500"),
  true,
  "SEC-018 regression: /api/ia/meeting must require GEMINI_API_KEY explicitly"
);
const migration010 = read(
  "supabase/operational-plane/migrations/010_memberships_team_and_legislative_grants.sql"
);
assert.equal(
  migration010.includes("is_active_org_member") &&
    migration010.includes("security definer") &&
    migration010.includes("smart_recipients") &&
    migration010.includes("document_protocols"),
  true,
  "SEC-018 regression: migration 010 must define SECURITY DEFINER is_active_org_member and legislative grants"
);
assert.equal(
  cabinetMgmt.includes("inviteTeamMemberAction") &&
    cabinetMgmt.includes("membershipId === auth.membershipId"),
  true,
  "SEC-018 regression: cabinet-management must enforce inviteTeamMemberAction & self-lockout guards"
);

// SEC-019: Master Control Plane must enforce AAL2 MFA, schema-aware queries, 2-person custody, self-lockout protection, and audit logging
const masterCpHelper = read("apps/master/src/lib/supabase/control-plane.ts");
assert.equal(
  masterCpHelper.includes('aalData?.currentLevel !== "aal2"') &&
    masterCpHelper.includes("cpQuery"),
  true,
  "SEC-019 regression: Master control-plane helper must enforce AAL2 MFA and schema-aware cpQuery"
);

const masterCpActions = read("apps/master/src/lib/actions/control-plane.ts");
assert.equal(
  masterCpActions.includes("requireVerifiedMasterContext") &&
    masterCpActions.includes("reqRow.requested_by === admin.id") &&
    masterCpActions.includes("adminId === admin.id") &&
    masterCpActions.includes("logPlatformAuditEvent"),
  true,
  "SEC-019 regression: Master control-plane actions must enforce verified AAL2 context, 2-person custody, self-lockout protection, and audit logging"
);

console.log("✔ Security regression checks passed (SEC-001..SEC-019)");

// SEC-020: Master middleware with basePath /master must explicitly match root "/" so GET /master cannot bypass auth/MFA
assert.equal(
  masterMiddleware.includes('"/"') && masterMiddleware.includes("matcher:"),
  true,
  "SEC-020 regression: apps/master middleware matcher must explicitly include \"/\" for basePath /master protection"
);

// SEC-021: Master Control Plane must enforce granular RBAC permissions alongside AAL2 MFA
const masterRbac = read("apps/master/src/lib/rbac/index.ts");
const migration012 = read(
  "supabase/operational-plane/migrations/012_rls_owner_admin_and_control_plane_rbac.sql"
);
assert.equal(
  masterRbac.includes("MASTER_PERMISSIONS") &&
    masterRbac.includes("hasMasterPermission") &&
    masterCpActions.includes("MASTER_PERMISSIONS.TENANTS_MANAGE") &&
    migration012.includes("platform_role_permissions"),
  true,
  "SEC-021 regression: Master Control Plane must define and enforce granular RBAC permissions"
);

// SEC-022: Master middleware must follow default-deny for all routes (including /configuracoes and /api/*)
assert.equal(
  masterMiddleware.includes("isApiRoute") &&
    masterMiddleware.includes("Default-deny") &&
    !masterMiddleware.includes("const isProtectedRoute"),
  true,
  "SEC-022 regression: apps/master middleware must apply default-deny instead of a narrow allowlist"
);

// SEC-023: Client tenant context persistence, owner/admin RLS migration 012, and non-deprecated Gemini models
const tenantContext = read("apps/client/src/lib/tenant/context.tsx");
assert.equal(
  tenantContext.includes("readActiveOrgCookie") &&
    migration012.includes("organizations_update_admin") &&
    migration012.includes("'owner'") &&
    !iaBriefingRoute.includes("gemini-2.5") &&
    !iaCaption.includes("gemini-2.5"),
  true,
  "SEC-023 regression: tenant cookie persistence, owner/admin RLS, or Gemini model standard missing"
);

console.log("✔ Security regression checks passed (SEC-001..SEC-023)");

// SEC-024: Server-side module entitlements enforcement in client routes and Control Plane helper
const entHelper = read("apps/client/src/lib/tenant/entitlements.ts");
const entRoute = read("apps/client/src/app/api/tenant/entitlements/route.ts");
const clientShell = read("apps/client/src/components/client-shell.tsx");
assert.equal(
  entHelper.includes("tenant_module_entitlements") &&
    entHelper.includes("isModuleEnabledForOrganization") &&
    entHelper.includes("requireModuleEnabled") &&
    entRoute.includes("memberships") &&
    iaAssist.includes('"assistive_ai"') &&
    clientShell.includes("isModuleEnabled"),
  true,
  "SEC-024 regression: Control Plane entitlements must be verified via active membership and enforced in server APIs & ClientShell"
);

// SEC-025: Delegated OP-05 vault access & report status transitions must enforce active org leadership
const reportsIdRoute = read("apps/client/src/app/api/reports/[id]/route.ts");
assert.equal(
  reportsIdRoute.includes("requireLeadership: true") &&
    reportsIdRoute.includes("requireApiOrgModule") &&
    reportsIdRoute.includes('"reports_vault"') &&
    reportsIdRoute.includes("memberships") &&
    reportsIdRoute.includes("expires_at") &&
    reportsIdRoute.includes("report_access_grants"),
  true,
  "SEC-025 regression: /api/reports/[id] must enforce leadership RBAC, target membership, and expiring grants"
);

// SEC-026: Januária LOM/RI legislative preset and Red Flag Checker guardrails
const januariaPreset = read("apps/client/src/lib/legislative/presets/januaria-mg.ts");
const redFlagChecker = read("apps/client/src/lib/legislative/red-flag-checker.ts");
assert.equal(
  januariaPreset.includes("Lei Orgânica Municipal nº 1/1990") &&
    januariaPreset.includes("mandatoryComplementaryMatters") &&
    redFlagChecker.includes("RESERVED_INITIATIVE_RISK") &&
    redFlagChecker.includes("COMPLEMENTARY_LAW_MATTER") &&
    redFlagChecker.includes("LIVING_PERSON_NAMING_RISK"),
  true,
  "SEC-026 regression: Januária legislative preset & Red Flag Checker must enforce LOM Arts. 48/49/178 rules"
);

// SEC-027: Multi-tenant scoping in operational routes & zero PII leak on public protocol lookup
const territorialRoute = read("apps/client/src/app/api/territorial/summary/route.ts");
const crmCitizenRoute = read("apps/client/src/app/api/crm/citizen/[id]/route.ts");
const publicIntakeRoute = read("apps/client/src/app/api/public/intake/route.ts");
const intakeGetSection = publicIntakeRoute.split("export async function POST")[0] || "";
assert.equal(
  territorialRoute.includes("requireApiOrgModule") &&
    territorialRoute.includes('"demands"') &&
    crmCitizenRoute.includes("requireApiOrgModule") &&
    crmCitizenRoute.includes('"crm"') &&
    crmCitizenRoute.includes("organization_id") &&
    intakeGetSection.includes("protocol, status, created_at, updated_at") &&
    !intakeGetSection.includes("citizens") &&
    !intakeGetSection.includes("requester_name") &&
    !intakeGetSection.includes("requester_phone"),
  true,
  "SEC-027 regression: Territorial/CRM endpoints must enforce active org membership and GET /api/public/intake must never leak PII"
);

// SEC-028: Master provisioning role normalization & RBAC permission checks
const masterOrgsActions = read("apps/master/src/lib/actions/master-organizations.ts");
const masterConnActions = read("apps/master/src/lib/actions/connections.ts");
assert.equal(
  masterOrgsActions.includes("normalizeClientRole") &&
    masterOrgsActions.includes('"parliamentarian"') &&
    masterOrgsActions.includes('"chief_of_staff"') &&
    masterConnActions.includes("MASTER_PERMISSIONS.ORGANIZATIONS_MANAGE"),
  true,
  "SEC-028 regression: Master actions must normalize client roles to valid DB CHECK values and enforce ORGANIZATIONS_MANAGE"
);

// SEC-029: New AI document generator & Tribuna speech endpoints must enforce auth, memberships, entitlement, and rate limit
const genDocRoute = read("apps/client/src/app/api/ia/generate-document/route.ts");
const speechRoute = read("apps/client/src/app/api/ia/speech/route.ts");
for (const [label, src] of [
  ["/api/ia/generate-document", genDocRoute],
  ["/api/ia/speech", speechRoute],
] as const) {
  assert.equal(
    src.includes("requireApiOrgModule") &&
      src.includes('"assistive_ai"') &&
      src.includes("checkRateLimitAsync"),
    true,
    `SEC-029 regression: ${label} missing auth, memberships, entitlement, or rate-limit guard`
  );
}

// SEC-030: AI legislative endpoints must isolate whistleblower vault (OP-05) and run legal risk checkers
assert.equal(
  !/\.from\(["']reports["']\)/.test(genDocRoute) &&
    !/\.from\(["']reports["']\)/.test(speechRoute) &&
    genDocRoute.includes("runRedFlagChecker") &&
    genDocRoute.includes("checkDocumentCompetency") &&
    genDocRoute.includes("findRelevantJanuariaArticles"),
  true,
  "SEC-030 regression: AI endpoints must not access reports table and must enforce LOM/RI red-flag/competency checks"
);

// SEC-031: New DB tables must enable RLS with membership isolation & proper grants + amendment actions must validate tenant access
const legMigration = read("supabase/migrations/20261215_legislative_ai_and_amendments.sql");
const grantsMigration = read("supabase/migrations/20261216_legislative_grants.sql");
assert.equal(
  legMigration.includes("ALTER TABLE public.legal_norm_articles ENABLE ROW LEVEL SECURITY") &&
    legMigration.includes("ALTER TABLE public.parliamentary_amendments ENABLE ROW LEVEL SECURITY") &&
    legMigration.includes("FROM public.memberships m") &&
    grantsMigration.includes("GRANT SELECT ON TABLE public.legal_norm_articles TO authenticated") &&
    grantsMigration.includes(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.parliamentary_amendments TO authenticated"
    ) &&
    cabinetMgmt.includes("listParliamentaryAmendmentsAction") &&
    cabinetMgmt.includes("upsertParliamentaryAmendmentAction") &&
    cabinetMgmt.includes("deleteParliamentaryAmendmentAction"),
  true,
  "SEC-031 regression: 20261215/20261216 migrations RLS/grants or parliamentary amendment tenant actions missing"
);

// SEC-032: Multi-tenant norms isolation (per-organization RLS & scoped lookup)
const normsIsolationMig = read("supabase/migrations/20261218150000_multi_tenant_norms_isolation.sql");
const normasSearchRoute = read("apps/client/src/app/api/normas/search/route.ts");
const tenantNormsLib = read("apps/client/src/lib/legislative/tenant-norms.ts");
assert.equal(
  normsIsolationMig.includes("CREATE OR REPLACE FUNCTION public.can_read_norm_document") &&
    normsIsolationMig.includes("CREATE POLICY legal_norm_articles_authenticated_read") &&
    normasSearchRoute.includes("resolveChamberNormScope") &&
    tenantNormsLib.includes('.eq("organization_id", opts.targetOrgId)'),
  true,
  "SEC-032 regression: multi-tenant norms isolation missing in migration, helper, or /api/normas/search"
);

// SEC-033: /api/normas/import-pdf must enforce module guard, write role check, and rate limit
const importNormPdfRoute = read("apps/client/src/app/api/normas/import-pdf/route.ts");
assert.equal(
  importNormPdfRoute.includes("requireApiOrgModule") &&
    importNormPdfRoute.includes('"legislative"') &&
    importNormPdfRoute.includes("can_write_norm_document") &&
    importNormPdfRoute.includes("checkRateLimitAsync"),
  true,
  "SEC-033 regression: /api/normas/import-pdf missing auth, module guard, role check, or rate limit"
);

// SEC-034: chamber_governance_configs RLS + custom domain host lookup hardening + gabinete360.br support
const govCfgMig = read("supabase/migrations/20261218140000_chamber_governance_configs_and_mesa_roles.sql");
const customHostMig = read("supabase/migrations/20261218160000_custom_domain_host_lookup.sql");
const clientMw = read("apps/client/src/middleware.ts");
assert.equal(
  govCfgMig.includes("ALTER TABLE public.chamber_governance_configs ENABLE ROW LEVEL SECURITY") &&
    customHostMig.includes("SECURITY DEFINER") &&
    customHostMig.includes("SET search_path") &&
    clientMw.includes("gabinete360") &&
    clientMw.includes("resolveCustomHostTenantSlug"),
  true,
  "SEC-034 regression: chamber governance RLS, hardened custom domain lookup, or gabinete360.br middleware support missing"
);

// SEC-035: CI workflow and .env.example must never ship real Supabase fallback URLs or keys
for (const cfgPath of [".github/workflows/ci.yml", ".env.example"]) {
  const cfg = read(cfgPath);
  assert.equal(
    cfg.includes("efughosfkbirbjaqwyya") || cfg.includes("sb_publishable_ftto26963Xzb"),
    false,
    `SEC-035 regression: hardcoded Supabase URL or key found in ${cfgPath}`
  );
}

// SEC-036: Plenary LED panel broadcast URL HTTPS sanitization, secret-session lock & scoped camera Permissions-Policy
const ledUtils = read("apps/client/src/lib/legislative/plenary-led-utils.ts");
const displayShell = read("apps/client/src/components/plenary/plenary-display-shell.tsx");
const clientNextCfg = read("apps/client/next.config.ts");
assert.equal(
  ledUtils.includes('parsed.protocol !== "https:"') &&
    displayShell.indexOf("if (data.secretSessionLock)") < displayShell.indexOf("if (fullBleed)") &&
    clientNextCfg.includes('/painel/:path*') &&
    clientNextCfg.includes("camera=()"),
  true,
  "SEC-036 regression: LED panel HTTPS validation, secret lock precedence, or scoped camera policy missing"
);

// SEC-037: Append-only legislative history, book immutability triggers, and trigger EXECUTE revocations
const legHistoryMig = read(
  "supabase/migrations/20261218180000_legislative_crud_discussions_and_history.sql"
);
const revokeTriggerMig = read(
  "supabase/migrations/20261218182000_revoke_trigger_function_execute_grants.sql"
);
assert.equal(
  legHistoryMig.includes("ALTER TABLE public.legislative_history_events ENABLE ROW LEVEL SECURITY") &&
    legHistoryMig.includes("REVOKE ALL ON public.legislative_history_events FROM anon, authenticated") &&
    legHistoryMig.includes("GRANT SELECT, INSERT ON public.legislative_history_events TO authenticated") &&
    legHistoryMig.includes("CREATE TRIGGER trg_legislative_history_immutable") &&
    legHistoryMig.includes("CREATE TRIGGER trg_norm_node_versions_immutable") &&
    legHistoryMig.includes("CREATE TRIGGER trg_document_versions_immutable") &&
    legHistoryMig.includes("CREATE TRIGGER trg_protect_signed_book_entry") &&
    revokeTriggerMig.includes("REVOKE EXECUTE ON FUNCTION public.prevent_history_table_mutation() FROM PUBLIC, anon, authenticated") &&
    revokeTriggerMig.includes("REVOKE EXECUTE ON FUNCTION public.prevent_immutable_history_mutation() FROM PUBLIC, anon, authenticated") &&
    revokeTriggerMig.includes("REVOKE EXECUTE ON FUNCTION public.protect_signed_book_entry_mutation() FROM PUBLIC, anon, authenticated"),
  true,
  "SEC-037 regression: immutable history RLS/triggers or trigger EXECUTE revocations missing"
);

// SEC-038: Archived norms readable only by authorized norm editors, and DELETE on legislative tables requires admin role
assert.equal(
  legHistoryMig.includes("(is_active = true AND public.can_read_norm_document(organization_id))") &&
    legHistoryMig.includes("OR public.can_write_norm_document(organization_id)") &&
    legHistoryMig.includes("CREATE POLICY legislative_items_member_delete") &&
    legHistoryMig.includes("CREATE POLICY smart_recipients_delete") &&
    legHistoryMig.includes("CREATE POLICY document_protocols_delete") &&
    legHistoryMig.includes("CREATE POLICY parliamentary_amendments_delete") &&
    legHistoryMig.includes("CREATE POLICY document_ingestions_delete") &&
    legHistoryMig.includes("public.can_admin_legislative_org("),
  true,
  "SEC-038 regression: archived norms RLS isolation or admin-only DELETE policies missing"
);

// SEC-039: deletePdfIngestionAction must authenticate, require admin role, and preserve Storage files for committed items
const pdfIngestionActions = read("apps/client/src/lib/actions/pdf-ingestion.ts");
assert.equal(
  pdfIngestionActions.includes("supabase.auth.getUser()") &&
    pdfIngestionActions.includes("can_admin_legislative_org") &&
    pdfIngestionActions.includes("hasActiveLinkedItem") &&
    pdfIngestionActions.includes('deleted_at: new Date().toISOString()'),
  true,
  "SEC-039 regression: deletePdfIngestionAction missing auth, admin check, or Storage preservation guard"
);

// SEC-040: Advisor removal & trash restore must validate chamber/org boundaries and legislative admin authorization
const chamberGovActions = read("apps/client/src/lib/actions/chamber-governance.ts");
const legHistoryActions = read("apps/client/src/lib/actions/legislative-history.ts");
assert.equal(
  chamberGovActions.includes("belongsToChamber") &&
    chamberGovActions.includes('.eq("organization_id", membershipRow.organization_id)') &&
    legHistoryActions.includes("can_admin_legislative_org") &&
    legHistoryActions.includes("recordLegislativeHistory("),
  true,
  "SEC-040 regression: cross-chamber advisor deletion guard or trash restore admin guard missing"
);

// SEC-041: Plenary attendance validation, blank vote schema, and symbolic verification history snapshot
const plenaryActions = read("apps/client/src/lib/actions/plenary.ts");
const schemasSrc = read("apps/client/src/lib/validation/schemas.ts");
assert.equal(
  plenaryActions.includes("const parsedAtt = plenaryAttendanceInputSchema.safeParse(input)") &&
    schemasSrc.includes('candidateId: z.union([UUID_STRING, z.literal("branco")])') &&
    plenaryActions.includes('action: "vote_reset"') &&
    plenaryActions.includes("previous_votes: prevVotes ?? []"),
  true,
  "SEC-041 regression: plenary attendance schema, blank vote schema, or symbolic_verify snapshot missing"
);

// SEC-042: Display API respects cleared active_agenda_item_id, masks secret ballots, and Plenario links require resolved slug
const plenaryDisplayApi = read("apps/client/src/app/api/public/plenary-display/route.ts");
const plenarioHub = read("apps/client/src/app/legislativo/plenario/page.tsx");
assert.equal(
  plenaryDisplayApi.includes("sessionRow.active_agenda_item_id") &&
    !plenaryDisplayApi.includes("?? agendaItems[0]") &&
    plenaryDisplayApi.includes('activeItem.voting_mode === "secreta"') &&
    plenaryDisplayApi.includes('activeItem.voting_status === "voting_open"') &&
    plenarioHub.includes("effectiveChamberSlug ? ("),
  true,
  "SEC-042 regression: plenary-display active item clearing, secret ballot masking, or slug link guard missing"
);

console.log("✔ Security regression checks passed (SEC-001..SEC-042)");

// SEC-043: Phase P1-P2 atomic secret ballot & public display strict secret-session lock
const p1BugfixMig = read("supabase/migrations/20261224100000_phase_p1_bugfixes_indexes_and_atomic_secret_vote.sql");
const plenaryBroadcastLib = read("apps/client/src/lib/legislative/plenary-broadcast.ts");
assert.equal(
  p1BugfixMig.includes("CREATE OR REPLACE FUNCTION public.cast_secret_ballot_atomic") &&
    plenaryActions.includes('rpc("cast_secret_ballot_atomic"') &&
    plenaryDisplayApi.includes("if (sessionRow.is_secret_session)") &&
    plenaryBroadcastLib.includes("BroadcastChannel"),
  true,
  "SEC-043 regression: atomic secret ballot RPC, broadcast channel, or strict secret display lock missing"
);

// SEC-044: Phase P3 online presence RLS, invite activation RPC & public Telão privacy (never expose online portal badges publicly)
const p3PresenceMig = read("supabase/migrations/20261224120000_phase_p3_online_presence_and_councilor_sync.sql");
const heartbeatRoute = read("apps/client/src/app/api/presence/heartbeat/route.ts");
const principalPage = read("apps/client/src/app/painel/[slug]/principal/page.tsx");
const suportePage = read("apps/client/src/app/painel/[slug]/suporte/page.tsx");
assert.equal(
  p3PresenceMig.includes("ALTER TABLE public.chamber_councilor_presence ENABLE ROW LEVEL SECURITY") &&
    p3PresenceMig.includes("CREATE OR REPLACE FUNCTION public.activate_my_invited_memberships()") &&
    p3PresenceMig.includes("GRANT EXECUTE ON FUNCTION public.activate_my_invited_memberships() TO authenticated") &&
    heartbeatRoute.includes("supabase.auth.getUser()") &&
    !principalPage.includes("chamber_councilor_presence") &&
    !suportePage.includes("chamber_councilor_presence"),
  true,
  "SEC-044 regression: presence RLS, invite activation grant, or public Telão online-presence exclusion missing"
);

// SEC-045: Phase P4 councilor self check-in for President/Secretary, closed-session locks & 'portal' CHECK
const p4PortalCheckMig = read("supabase/migrations/20261224123000_phase_p4_attendance_portal_check.sql");
assert.equal(
  plenaryActions.includes("const isSelfPortalCheckIn = !input.councilorId") &&
    plenaryActions.includes('session.status === "closed" || session.status === "cancelled"') &&
    p4PortalCheckMig.includes("'portal'::text") &&
    plenaryActions.includes("togglePlenaryRollCallAction") &&
    plenaryActions.includes("getMyPendingPlenaryCallAction"),
  true,
  "SEC-045 regression: Phase P4 self portal check-in, closed-session lock, or portal CHECK constraint missing"
);

// SEC-046: Phase P5 per-session official report API auth & secret ballot anonymity guarantee
const sessionReportApi = read("apps/client/src/app/api/legislative/sessions/[id]/report/route.ts");
const sessionReportLib = read("apps/client/src/lib/legislative/session-report.ts");
assert.equal(
  sessionReportApi.includes("supabase.auth.getUser()") &&
    sessionReportApi.includes("can_access_chamber_plenary") &&
    sessionReportLib.includes("nominalVotes: isSecret") &&
    sessionReportLib.includes("generateAndPersistSessionReport") &&
    sessionReportLib.includes("buildSessionReportPdf"),
  true,
  "SEC-046 regression: session report API auth or secret ballot anonymity guard missing"
);

// SEC-047: Phase P6 Master Control Center & manual billing isolation + password policy + CRC16 PIX
const p6BillingMig = read("supabase/migrations/20261224130000_phase_p6_master_control_and_manual_billing.sql");
const controlCenterActions = read("apps/master/src/lib/actions/master-control-center.ts");
const pixBrCodeLib = read("apps/master/src/lib/billing/pix-brcode.ts");
assert.equal(
  p6BillingMig.includes("ALTER TABLE control_plane.platform_billing_settings ENABLE ROW LEVEL SECURITY") &&
    p6BillingMig.includes("ALTER TABLE control_plane.manual_billing_charges ENABLE ROW LEVEL SECURITY") &&
    p6BillingMig.includes("REVOKE ALL ON TABLE control_plane.manual_billing_charges FROM anon, authenticated") &&
    controlCenterActions.includes("requireVerifiedMasterContext") &&
    controlCenterActions.includes("assertPasswordSecurity") &&
    pixBrCodeLib.includes("crc16Ccitt") &&
    pixBrCodeLib.includes('"br.gov.bcb.pix"'),
  true,
  "SEC-047 regression: Phase P6 manual billing RLS isolation, Master AAL2 guard, or PIX BRCode CRC16 missing"
);

console.log("✔ Extended security regression checks passed (SEC-043..SEC-047)");
