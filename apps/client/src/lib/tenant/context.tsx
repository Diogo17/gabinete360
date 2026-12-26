"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { usePathname } from "next/navigation";
import type {
  Organization,
  Membership,
  UserProfile,
  UserRole,
  ParliamentaryProfile,
} from "@gabinete360/types";
import { createClient } from "../supabase/client";
import type { TenantPlanLimits } from "./entitlements";
import { isLeadershipRole } from "../rbac/roles";

export interface JitSessionInfo {
  active: boolean;
  grantId: string;
  tenantId: string;
  tenantName: string;
  organizationId: string | null;
  organizationSlug: string | null;
  scope: string;
  purpose: string;
  expiresAt: string;
}

export interface OrganizationContextValue {
  organization: Organization | null;
  slug: string;
  membership: Membership | null;
  role: UserRole | null;
  profile: UserProfile | null;
  parliamentaryProfile: ParliamentaryProfile | null;
  availableOrganizations: Organization[];
  enabledModules: string[];
  entitlementsConfigured: boolean;
  planName: string | null;
  tenantStatus: string | null;
  isTenantSuspended: boolean;
  planLimits: TenantPlanLimits;
  isActiveChamberPresident: boolean;
  canManageChamber: boolean;
  isLeadership: boolean;
  jitSession: JitSessionInfo | null;
  endJitSession: () => Promise<void>;
  isModuleEnabled: (moduleKey: string) => boolean;
  isLoading: boolean;
  loadError: string | null;
  switchOrganization: (slug: string) => Promise<void>;
  refreshMembership: () => Promise<void>;
}

const OrganizationContext = createContext<OrganizationContextValue | undefined>(undefined);

const CONTEXT_TIMEOUT_MS = 8000;

function persistActiveOrgCookie(organizationId: string | null) {
  if (typeof document === "undefined") return;
  const secureFlag =
    typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  if (organizationId) {
    document.cookie = `gabinete360_org_id=${encodeURIComponent(
      organizationId
    )}; path=/; max-age=2592000; SameSite=Lax${secureFlag}`;
  } else {
    document.cookie = `gabinete360_org_id=; path=/; max-age=0; SameSite=Lax${secureFlag}`;
  }
}

function readActiveOrgCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("gabinete360_org_id="));
  if (!match) return null;
  const raw = decodeURIComponent(match.slice("gabinete360_org_id=".length));
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)
    ? raw
    : null;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout ao carregar ${label}`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface OrganizationProviderProps {
  children: React.ReactNode;
  initialSlug?: string;
  initialOrganization?: Organization | null;
  initialMembership?: Membership | null;
  initialOrganizations?: Organization[];
}

export function OrganizationProvider({
  children,
  initialSlug = "",
  initialOrganization = null,
  initialMembership = null,
  initialOrganizations = [],
}: OrganizationProviderProps) {
  const pathname = usePathname() || "/";
  const prevPathnameRef = useRef<string | null>(null);
  const bootstrappedRef = useRef<boolean>(Boolean(initialOrganization && initialMembership));
  const [slug, setSlug] = useState<string>(initialSlug);
  const [availableOrganizations, setAvailableOrganizations] = useState<Organization[]>(initialOrganizations);
  const [organization, setOrganization] = useState<Organization | null>(initialOrganization);
  const [membership, setMembership] = useState<Membership | null>(initialMembership);
  const [parliamentaryProfile, setParliamentaryProfile] = useState<ParliamentaryProfile | null>(null);
  const [enabledModules, setEnabledModules] = useState<string[]>([]);
  const [entitlementsConfigured, setEntitlementsConfigured] = useState<boolean>(false);
  const [planName, setPlanName] = useState<string | null>(null);
  const [tenantStatus, setTenantStatus] = useState<string | null>(null);
  const [isTenantSuspended, setIsTenantSuspended] = useState<boolean>(false);
  const [planLimits, setPlanLimits] = useState<TenantPlanLimits>({});
  const [isActiveChamberPresident, setIsActiveChamberPresident] = useState<boolean>(false);
  const [canManageChamber, setCanManageChamber] = useState<boolean>(false);
  const [jitSession, setJitSession] = useState<JitSessionInfo | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(!initialOrganization);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadEntitlements = useCallback(async (orgId: string | undefined) => {
    if (!orgId || typeof fetch === "undefined") {
      setEnabledModules([]);
      setEntitlementsConfigured(false);
      setPlanName(null);
      setTenantStatus(null);
      setIsTenantSuspended(false);
      setPlanLimits({});
      setIsActiveChamberPresident(false);
      setCanManageChamber(false);
      return;
    }
    try {
      const res = await withTimeout(
        fetch(`/api/tenant/entitlements?organizationId=${encodeURIComponent(orgId)}`),
        CONTEXT_TIMEOUT_MS,
        "módulos contratados"
      );
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.enabledModules)) {
        setEnabledModules(data.enabledModules);
        setEntitlementsConfigured(Boolean(data.configured));
        setPlanName(typeof data.planName === "string" ? data.planName : null);
        setTenantStatus(typeof data.tenantStatus === "string" ? data.tenantStatus : null);
        setIsTenantSuspended(Boolean(data.isSuspended));
        setPlanLimits(data.limits && typeof data.limits === "object" ? data.limits : {});
        setIsActiveChamberPresident(Boolean(data.isActiveChamberPresident));
        setCanManageChamber(Boolean(data.canManageChamber));
      }
    } catch {
      // Fallback resiliente mantém módulos padrão ativos
    }
  }, []);

  const loadParliamentaryProfile = useCallback(async (orgId: string | undefined) => {
    if (!orgId) {
      setParliamentaryProfile(null);
      return;
    }
    try {
      const supabase = createClient();
      const { data } = await withTimeout(
        Promise.resolve(
          supabase
            .from("parliamentary_profiles")
            .select("*")
            .eq("organization_id", orgId)
            .maybeSingle()
        ),
        CONTEXT_TIMEOUT_MS,
        "perfil parlamentar"
      );
      setParliamentaryProfile((data as ParliamentaryProfile | null) ?? null);
    } catch {
      setParliamentaryProfile(null);
    }
  }, []);

  const resolveCurrentUser = useCallback(async (supabase: ReturnType<typeof createClient>) => {
    try {
      const {
        data: { user },
      } = await withTimeout(supabase.auth.getUser(), CONTEXT_TIMEOUT_MS, "autenticação");
      if (user) return user;
    } catch {
      // Fallback para sessão em cache local caso getUser() sofra timeout ou lock contention
    }

    try {
      const {
        data: { session },
      } = await withTimeout(supabase.auth.getSession(), 4000, "sessão local");
      return session?.user ?? null;
    } catch {
      return null;
    }
  }, []);

  const loadUserContext = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const supabase = createClient();
      const user = await resolveCurrentUser(supabase);

      if (!user) {
        setOrganization(null);
        setMembership(null);
        setParliamentaryProfile(null);
        setAvailableOrganizations([]);
        return;
      }

      try {
        await supabase.rpc("activate_my_invited_memberships");
      } catch {
        // Ignora caso RPC ainda não exista em ambiente antigo
      }

      const [{ data: memberships, error: memErr }, { data: profileData }] = await withTimeout(
        Promise.all([
          supabase
            .from("memberships")
            .select("*, organization:organizations(*)")
            .eq("user_id", user.id)
            .eq("status", "active")
            .order("created_at", { ascending: true }),
          supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle(),
        ]),
        CONTEXT_TIMEOUT_MS,
        "dados do gabinete"
      );

      if (memErr) {
        setLoadError("Não foi possível consultar o vínculo do gabinete.");
        return;
      }

      if (!memberships || memberships.length === 0) {
        setOrganization(null);
        setMembership(null);
        setParliamentaryProfile(null);
        setAvailableOrganizations([]);
        setLoadError("Nenhum gabinete ativo vinculado a este usuário.");
        return;
      }

      const orgs = memberships
        .map((m: any) => m.organization)
        .filter(Boolean) as Organization[];
      setAvailableOrganizations(orgs);

      const persistedOrgId = readActiveOrgCookie();
      const targetMembership = initialSlug
        ? memberships.find((m: any) => m.organization?.slug === initialSlug) || memberships[0]
        : persistedOrgId
          ? memberships.find((m: any) => m.organization_id === persistedOrgId) || memberships[0]
          : memberships[0];

      if (targetMembership) {
        const orgObj = (targetMembership.organization || null) as Organization | null;
        setOrganization(orgObj);
        setSlug(orgObj?.slug || "");
        setIsTenantSuspended(Boolean(orgObj && orgObj.status && orgObj.status !== "active"));
        setTenantStatus(orgObj?.status ?? null);
        setMembership({
          id: targetMembership.id,
          organization_id: targetMembership.organization_id,
          user_id: targetMembership.user_id,
          role: targetMembership.role || "parliamentarian",
          status: targetMembership.status,
          joined_at: targetMembership.joined_at,
          created_at: targetMembership.created_at,
          profile: profileData || null,
        });
        persistActiveOrgCookie(orgObj?.id || null);
        await Promise.all([
          loadParliamentaryProfile(orgObj?.id),
          loadEntitlements(orgObj?.id),
        ]);
      }
    } catch (err) {
      console.error("Erro ao carregar contexto de organização:", err);
      setLoadError(
        err instanceof Error ? err.message : "Erro ao conectar com o servidor do gabinete."
      );
    } finally {
      setIsLoading(false);
    }
  }, [initialSlug, loadEntitlements, loadParliamentaryProfile, resolveCurrentUser]);

  useEffect(() => {
    let subscription: { unsubscribe: () => void } | null = null;
    try {
      const supabase = createClient();
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN") {
          bootstrappedRef.current = true;
          void loadUserContext();
        } else if (event === "SIGNED_OUT") {
          bootstrappedRef.current = false;
          setOrganization(null);
          setMembership(null);
          setParliamentaryProfile(null);
          setAvailableOrganizations([]);
          setEnabledModules([]);
          setEntitlementsConfigured(false);
          setPlanName(null);
          setTenantStatus(null);
          setIsTenantSuspended(false);
          setPlanLimits({});
          setIsActiveChamberPresident(false);
          setCanManageChamber(false);
          persistActiveOrgCookie(null);
          setIsLoading(false);
        }
      });
      subscription = data.subscription;
    } catch {
      // Ignora erro caso env vars não estejam definidas em contexto estático
    }

    return () => {
      subscription?.unsubscribe();
    };
  }, [loadUserContext]);

  useEffect(() => {
    const prevPath = prevPathnameRef.current;
    prevPathnameRef.current = pathname;

    if (initialOrganization && initialMembership) {
      setIsLoading(false);
      return;
    }

    const isAuthOrPublic =
      pathname === "/login" ||
      pathname.startsWith("/auth") ||
      pathname.startsWith("/portal") ||
      pathname.startsWith("/painel");

    const leftAuthRoute =
      prevPath !== null &&
      (prevPath === "/login" || prevPath.startsWith("/auth")) &&
      !isAuthOrPublic;

    if (isAuthOrPublic) {
      if (pathname === "/login" || pathname.startsWith("/auth")) {
        bootstrappedRef.current = false;
      }
      setIsLoading(false);
      return;
    }

    if (!bootstrappedRef.current || leftAuthRoute) {
      bootstrappedRef.current = true;
      void loadUserContext();
    }
  }, [pathname, initialOrganization, initialMembership, loadUserContext]);

  const switchOrganization = useCallback(
    async (targetSlug: string) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const targetOrg = availableOrganizations.find((o) => o.slug === targetSlug);
        if (!targetOrg) return;

        const supabase = createClient();
        const user = await resolveCurrentUser(supabase);
        if (!user) return;

        const [{ data: mem }, { data: profileData }] = await withTimeout(
          Promise.all([
            supabase
              .from("memberships")
              .select("*")
              .eq("user_id", user.id)
              .eq("organization_id", targetOrg.id)
              .eq("status", "active")
              .maybeSingle(),
            supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle(),
          ]),
          CONTEXT_TIMEOUT_MS,
          "troca de gabinete"
        );

        setSlug(targetSlug);
        setOrganization(targetOrg);
        persistActiveOrgCookie(targetOrg.id);
        if (mem) {
          setMembership({
            id: mem.id,
            organization_id: mem.organization_id,
            user_id: mem.user_id,
            role: mem.role,
            status: mem.status,
            joined_at: mem.joined_at,
            created_at: mem.created_at,
            profile: profileData || null,
          });
        }
        await Promise.all([
          loadParliamentaryProfile(targetOrg.id),
          loadEntitlements(targetOrg.id),
        ]);
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : "Erro ao alternar gabinete."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [availableOrganizations, loadEntitlements, loadParliamentaryProfile, resolveCurrentUser]
  );

  const refreshMembership = useCallback(async () => {
    if (!organization) {
      await loadUserContext();
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const supabase = createClient();
      const user = await resolveCurrentUser(supabase);
      if (!user) {
        await loadUserContext();
        return;
      }

      const [{ data: mem }, { data: orgData }, { data: profileData }] = await withTimeout(
        Promise.all([
          supabase
            .from("memberships")
            .select("*")
            .eq("user_id", user.id)
            .eq("organization_id", organization.id)
            .eq("status", "active")
            .maybeSingle(),
          supabase.from("organizations").select("*").eq("id", organization.id).maybeSingle(),
          supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle(),
        ]),
        CONTEXT_TIMEOUT_MS,
        "atualização do gabinete"
      );

      if (orgData) {
        const updatedOrg = orgData as Organization;
        setOrganization(updatedOrg);
        setAvailableOrganizations((prev) =>
          prev.map((o) => (o.id === updatedOrg.id ? updatedOrg : o))
        );
      }

      if (mem) {
        setMembership({
          id: mem.id,
          organization_id: mem.organization_id,
          user_id: mem.user_id,
          role: mem.role,
          status: mem.status,
          joined_at: mem.joined_at,
          created_at: mem.created_at,
          profile: profileData || null,
        });
      }
      await Promise.all([
        loadParliamentaryProfile(organization.id),
        loadEntitlements(organization.id),
      ]);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Erro ao atualizar dados do gabinete."
      );
    } finally {
      setIsLoading(false);
    }
  }, [organization, loadEntitlements, loadParliamentaryProfile, loadUserContext, resolveCurrentUser]);

  const isModuleEnabled = useCallback(
    (moduleKey: string) => {
      if (!entitlementsConfigured) return true;
      return enabledModules.includes(moduleKey);
    },
    [entitlementsConfigured, enabledModules]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isAuthOrPublic =
      pathname === "/login" ||
      pathname.startsWith("/auth") ||
      pathname.startsWith("/portal") ||
      pathname.startsWith("/painel");
    if (isAuthOrPublic) return;

    const url = new URL(window.location.href);
    const jitToken = url.searchParams.get("jit_grant");
    let cancelled = false;

    (async () => {
      if (jitToken) {
        const res = await fetch("/api/tenant/jit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ grantId: jitToken }),
        });
        const json = await res.json().catch(() => null);
        url.searchParams.delete("jit_grant");
        url.searchParams.delete("org");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
        if (!cancelled && res.ok && json?.active) {
          setJitSession(json as JitSessionInfo);
          void loadUserContext();
          return;
        }
      }
      const statusRes = await fetch("/api/tenant/jit", { cache: "no-store" });
      const statusJson = await statusRes.json().catch(() => null);
      if (!cancelled) {
        setJitSession(statusRes.ok && statusJson?.active ? (statusJson as JitSessionInfo) : null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pathname, loadUserContext]);

  const endJitSession = useCallback(async () => {
    await fetch("/api/tenant/jit", { method: "DELETE" }).catch(() => null);
    setJitSession(null);
  }, []);

  const isLeadership = isLeadershipRole(membership?.role || null, isActiveChamberPresident);

  const value: OrganizationContextValue = {
    organization,
    slug,
    membership,
    role: membership?.role || null,
    profile: membership?.profile || null,
    parliamentaryProfile,
    availableOrganizations,
    enabledModules,
    entitlementsConfigured,
    planName,
    tenantStatus,
    isTenantSuspended,
    planLimits,
    isActiveChamberPresident,
    canManageChamber,
    isLeadership,
    jitSession,
    endJitSession,
    isModuleEnabled,
    isLoading,
    loadError,
    switchOrganization,
    refreshMembership,
  };

  return (
    <OrganizationContext.Provider value={value}>
      {children}
    </OrganizationContext.Provider>
  );
}

export function useOrganization(): OrganizationContextValue {
  const context = useContext(OrganizationContext);
  if (!context) {
    throw new Error("useOrganization must be used within an OrganizationProvider");
  }
  return context;
}
