import { NextResponse, type NextRequest } from "next/server";
import { updateMasterSession } from "./lib/supabase/middleware";
import { findActiveMasterAdmin } from "./lib/auth/master-admin";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Public assets bypass
  const isPublicAsset =
    pathname.startsWith("/_next") ||
    pathname.startsWith("/static") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt";

  if (isPublicAsset) {
    return NextResponse.next();
  }

  // 2. Supabase session update + active Master Admin & AAL2 verification (no cookie-only bypass)
  const { supabaseResponse, user, supabase } = await updateMasterSession(request);

  const hasAuthSession = user !== null && supabase !== null;
  let hasActiveMasterAdmin = false;
  let adminCheckConfigured = false;
  let hasMfaVerified = false;

  if (hasAuthSession && user && supabase) {
    const adminCheck = await findActiveMasterAdmin(user.id);
    adminCheckConfigured = adminCheck.configured;
    hasActiveMasterAdmin = adminCheck.configured && adminCheck.admin !== null;

    if (hasActiveMasterAdmin) {
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      hasMfaVerified = aalData?.currentLevel === "aal2";
    }
  }

  const isAuthRoute = pathname === "/login" || pathname.startsWith("/auth");
  const isMfaRoute = pathname === "/mfa";

  // If on login page
  if (isAuthRoute) {
    if (hasAuthSession && hasActiveMasterAdmin && hasMfaVerified) {
      return NextResponse.redirect(new URL("/master", request.url));
    }
    if (hasAuthSession && hasActiveMasterAdmin && !hasMfaVerified) {
      return NextResponse.redirect(new URL("/master/mfa", request.url));
    }
    return supabaseResponse;
  }

  // If on MFA challenge page
  if (isMfaRoute) {
    if (!hasAuthSession) {
      return NextResponse.redirect(new URL("/master/login", request.url));
    }
    if (!adminCheckConfigured) {
      return NextResponse.redirect(new URL("/master/login?error=admin_unconfigured", request.url));
    }
    if (!hasActiveMasterAdmin) {
      return NextResponse.redirect(new URL("/master/login?error=forbidden", request.url));
    }
    if (hasMfaVerified) {
      return NextResponse.redirect(new URL("/master", request.url));
    }
    return supabaseResponse;
  }

  // 3. Protected administrative routes
  const isProtectedRoute =
    pathname === "/" ||
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/clientes") ||
    pathname.startsWith("/organizacoes") ||
    pathname.startsWith("/planos") ||
    pathname.startsWith("/modulos") ||
    pathname.startsWith("/administradores") ||
    pathname.startsWith("/provisionamento") ||
    pathname.startsWith("/monitoramento") ||
    pathname.startsWith("/auditoria") ||
    pathname.startsWith("/suporte");

  if (isProtectedRoute) {
    if (!hasAuthSession) {
      const loginUrl = new URL("/master/login", request.url);
      loginUrl.searchParams.set("error", "unauthorized");
      loginUrl.searchParams.set("redirectedFrom", pathname);
      return NextResponse.redirect(loginUrl);
    }

    if (!adminCheckConfigured) {
      return NextResponse.redirect(new URL("/master/login?error=admin_unconfigured", request.url));
    }

    if (!hasActiveMasterAdmin) {
      return NextResponse.redirect(new URL("/master/login?error=forbidden", request.url));
    }

    // If authenticated active Master Admin has not satisfied MFA AAL2, force MFA step-up
    if (!hasMfaVerified) {
      return NextResponse.redirect(new URL("/master/mfa", request.url));
    }
  }

  return supabaseResponse;
}

export const config = {
  runtime: "nodejs",
  matcher: [
    "/",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
