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

// SEC-002: WhatsApp webhook must fail-closed when WHATSAPP_WEBHOOK_SECRET is missing
const whatsappWebhook = read("apps/client/src/app/api/whatsapp/webhook/route.ts");
assert.equal(
  whatsappWebhook.includes("if (!webhookSecret)"),
  true,
  "SEC-002 regression: webhook must fail-closed when WHATSAPP_WEBHOOK_SECRET is missing"
);

// SEC-003: Public intake must not use hardcoded fallback organization_id
const publicIntake = read("apps/client/src/app/api/public/intake/route.ts");
assert.equal(
  publicIntake.includes("a0000000-0000-0000-0000-000000000001"),
  false,
  "SEC-003 regression: hardcoded organization_id fallback detected"
);

// SEC-004: Signature request must check memberships and persist to signature_requests
const signatureRequest = read("apps/client/src/app/api/signature/request/route.ts");
assert.equal(
  signatureRequest.includes('.from("memberships")') || signatureRequest.includes(".from('memberships')"),
  true,
  "SEC-004 regression: membership check missing in /api/signature/request"
);
assert.equal(
  signatureRequest.includes("signature_requests"),
  true,
  "SEC-004 regression: persistence to signature_requests missing"
);

// SEC-005: IA assist must check memberships
const iaAssist = read("apps/client/src/app/api/ia/assist/route.ts");
assert.equal(
  iaAssist.includes('.from("memberships")'),
  true,
  "SEC-005 regression: membership check missing in /api/ia/assist"
);

// SEC-006: IA caption must check memberships
const iaCaption = read("apps/client/src/app/api/ia/caption/route.ts");
assert.equal(
  iaCaption.includes('.from("memberships")'),
  true,
  "SEC-006 regression: membership check missing in /api/ia/caption"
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

// SEC-010: LGPD Art. 18 endpoint must isolate by organization_id and require ADMIN_ROLES for anonymization
const lgpdRoute = read("apps/client/src/app/api/lgpd/citizen-rights/route.ts");
assert.equal(
  lgpdRoute.includes('.from("memberships")') &&
    lgpdRoute.includes("organization_id") &&
    lgpdRoute.includes("ADMIN_ROLES"),
  true,
  "SEC-010 regression: tenant isolation or ADMIN_ROLES check missing in /api/lgpd/citizen-rights"
);

console.log("✔ Security regression checks passed (SEC-001..SEC-010)");
