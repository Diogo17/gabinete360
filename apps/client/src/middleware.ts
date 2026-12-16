import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "./lib/supabase/middleware";

const CUSTOM_HOST_CACHE = new Map<string, { slug: string | null; exp: number }>();

/**
 * Resolves tenant slug from request hostname or pathname.
 */
export function resolveTenantSlug(hostname: string, pathname: string): string | null {
  const host = (hostname || "").toLowerCase().replace(/:\d+$/, "");
  const match = host.match(/^([a-z0-9-]+)\.gabinete360\.(?:br|com\.br)$/);
  if (match && match[1] && !["www", "app", "master"].includes(match[1])) {
    return match[1];
  }

  const matchPath = pathname.match(/^\/org\/([a-z0-9-]+)/i);
  if (matchPath && matchPath[1]) {
    return matchPath[1].toLowerCase();
  }

  return null;
}

async function resolveCustomHostTenantSlug(hostname: string): Promise<string | null> {
  const host = (hostname || "").toLowerCase().replace(/:\d+$/, "").trim();
  if (
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".vercel.app") ||
    host === "gabinete360.br" ||
    host.endsWith(".gabinete360.br") ||
    host === "gabinete360.com.br" ||
    host.endsWith(".gabinete360.com.br")
  ) {
    return null;
  }

  const cached = CUSTOM_HOST_CACHE.get(host);
  if (cached && cached.exp > Date.now()) {
    return cached.slug;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/resolve_tenant_slug_by_host`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_host: host }),
    });
    if (!res.ok) return null;
    const slug = (await res.json()) as string | null;
    const normalized = typeof slug === "string" && slug.trim() ? slug.trim().toLowerCase() : null;
    CUSTOM_HOST_CACHE.set(host, { slug: normalized, exp: Date.now() + 60_000 });
    return normalized;
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hostname = request.headers.get("host") || "";
  const lowerPath = pathname.toLowerCase();

  // 1. Resolve tenant slug (subdomínio gabinete360.br, prefixo /org/ ou domínio personalizado)
  const tenantSlug =
    resolveTenantSlug(hostname, pathname) ?? (await resolveCustomHostTenantSlug(hostname));

  // 2. Public bypass list: assets, public portal, health endpoints
  const isPublicAsset =
    lowerPath.startsWith("/_next") ||
    lowerPath.startsWith("/static") ||
    lowerPath.startsWith("/api/public") ||
    lowerPath === "/api/health" ||
    lowerPath === "/favicon.ico" ||
    lowerPath === "/robots.txt";

  const isPublicPortal =
    lowerPath.startsWith("/portal") ||
    lowerPath.startsWith("/painel") ||
    lowerPath.startsWith("/p/") ||
    lowerPath === "/p";

  const isAuthRoute =
    lowerPath === "/login" ||
    lowerPath.startsWith("/auth");

  if (isPublicAsset || isPublicPortal) {
    const response = NextResponse.next();
    if (tenantSlug) {
      response.headers.set("x-tenant-slug", tenantSlug);
    }
    return response;
  }

  // 3. Supabase session validation
  const { supabaseResponse, user } = await updateSession(request);

  if (tenantSlug) {
    supabaseResponse.headers.set("x-tenant-slug", tenantSlug);
  }

  // If already on auth routes
  if (isAuthRoute) {
    if (user) {
      // Authenticated users visiting /login are redirected to home
      return NextResponse.redirect(new URL("/", request.url));
    }
    return supabaseResponse;
  }

  // 4. Protected private operational routes
  const isProtectedRoute =
    lowerPath === "/" ||
    lowerPath.startsWith("/dashboard") ||
    lowerPath.startsWith("/demandas") ||
    lowerPath.startsWith("/cidadaos") ||
    lowerPath.startsWith("/agenda") ||
    lowerPath.startsWith("/equipe") ||
    lowerPath.startsWith("/tarefas") ||
    lowerPath.startsWith("/legislativo") ||
    lowerPath.startsWith("/plenario") ||
    lowerPath.startsWith("/normas") ||
    lowerPath.startsWith("/assinar") ||
    lowerPath.startsWith("/fiscalizacao") ||
    lowerPath.startsWith("/participacao") ||
    lowerPath.startsWith("/denuncias") ||
    lowerPath.startsWith("/ia") ||
    lowerPath.startsWith("/configuracoes") ||
    lowerPath.startsWith("/org");

  // In production, unauthenticated users accessing protected routes must log in
  // Allow root path in demo preview if not explicitly unauthenticated on a protected subroute
  if (!user && isProtectedRoute) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("error", "unauthorized");
    loginUrl.searchParams.set("redirectedFrom", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return supabaseResponse;
}

export const config = {
  runtime: "nodejs",
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
