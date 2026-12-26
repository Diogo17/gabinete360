"use client";

import React, { useEffect, useState, useCallback } from "react";
import Image from "next/image";
import { useRouter, usePathname } from "next/navigation";
import { useOrganization } from "../lib/tenant/context";
import { OrganizationSwitcher } from "./org-switcher";
import { signOut } from "../lib/auth/actions";
import { createClient } from "../lib/supabase/client";
import { AppShell, ForbiddenState, Modal } from "@gabinete360/ui";
import type { BreadcrumbCrumb, NavGroup, AppNotification } from "@gabinete360/ui";
import { QuickNormDrawer } from "./quick-norm-drawer";
import { PlenaryRollCallBanner } from "./plenary/plenary-roll-call-banner";
import {
  LayoutDashboard,
  Inbox,
  Users,
  Calendar,
  CheckSquare,
  FileSpreadsheet,
  Search,
  Sparkles,
  Shield,
  HelpCircle,
  UserCheck,
  Globe,
  Settings,
  FileUp,
  BookOpen,
  BookMarked,
  Clock,
  Coins,
  FileCheck2,
  FileText,
  History,
  Send,
  Tv2,
  Monitor,
  Vote,
} from "lucide-react";

const MEMBERSHIP_ROLE_LABELS: Record<string, string> = {
  parliamentarian: "Parlamentar",
  chief_of_staff: "Chefe de Gabinete",
  advisor: "Assessor(a) Parlamentar",
  staff: "Equipe Operacional",
  intern: "Estagiário(a)",
  owner: "Titular do Gabinete",
  admin: "Administrador(a)",
  president: "Presidente da Câmara",
  mesa_secretary: "Secretário(a) da Mesa",
  session_operator: "Operador de Plenário",
  councilor: "Vereador(a)",
  councilor_advisor: "Assessor(a) de Bancada",
  legislative_clerk: "Secretário(a) Legislativo",
  legal_counsel: "Procurador(a) Jurídico",
  viewer: "Observador(a)",
};

export interface ClientShellProps {
  children: React.ReactNode;
  breadcrumbs?: BreadcrumbCrumb[];
  topbarActions?: React.ReactNode;
}

export function ClientShell({
  children,
  breadcrumbs,
  topbarActions,
}: ClientShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const {
    organization,
    profile,
    parliamentaryProfile,
    role,
    isModuleEnabled,
    entitlementsConfigured,
    isTenantSuspended,
    tenantStatus,
    jitSession,
    endJitSession,
    isLoading,
    loadError,
  } = useOrganization();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [globalQuery, setGlobalQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [normLookupTick, setNormLookupTick] = useState(0);
  const [searchResults, setSearchResults] = useState<{
    demands: Array<{ id: string; title: string; protocol: string; status: string }>;
    citizens: Array<{ id: string; name: string; neighborhood: string | null }>;
    legislative: Array<{ id: string; number: string; title: string; type: string }>;
  } | null>(null);

  const orgId = organization?.id;

  useEffect(() => {
    const trimmed = globalQuery.trim();
    if (!orgId || trimmed.length < 2) {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(trimmed)}&organizationId=${encodeURIComponent(orgId)}`
        );
        const json = await res.json().catch(() => null);
        if (!cancelled && res.ok && json?.results) {
          setSearchResults(json.results);
          setSearchOpen(true);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [globalQuery, orgId]);

  const [sidebarChamberSlug, setSidebarChamberSlug] = useState<string>("");
  const [sidebarChamberId, setSidebarChamberId] = useState<string>("");

  useEffect(() => {
    if (!orgId) {
      setSidebarChamberSlug("");
      setSidebarChamberId("");
      return;
    }
    if (organization?.kind === "chamber" && organization.slug) {
      setSidebarChamberSlug(organization.slug);
      setSidebarChamberId(orgId);
      return;
    }
    let cancelled = false;
    const supabase = createClient();
    supabase
      .rpc("get_chamber_governance_context", { p_org_id: orgId })
      .then(({ data }) => {
        if (!cancelled && data?.chamber?.slug) {
          setSidebarChamberSlug(String(data.chamber.slug));
        }
        if (!cancelled && data?.chamber?.id) {
          setSidebarChamberId(String(data.chamber.id));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, organization?.kind, organization?.slug]);

  // Presença online do vereador no portal (Heartbeat no banco + Realtime Presence por Câmara)
  useEffect(() => {
    if (!orgId || isTenantSuspended) return;
    let cancelled = false;
    const supabase = createClient();
    const presenceChannels = new Map<string, ReturnType<typeof supabase.channel>>();

    async function sendHeartbeat() {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/presence/heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: orgId,
            surface: pathname || "/dashboard",
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          tracked?: boolean;
          councilorIds?: string[];
          chamberIds?: string[];
          lastSeenAt?: string;
        } | null;
        if (
          cancelled ||
          !json?.ok ||
          !json.tracked ||
          !Array.isArray(json.councilorIds) ||
          json.councilorIds.length === 0
        ) {
          return;
        }

        const chamberList = Array.isArray(json.chamberIds) ? json.chamberIds : [];
        for (const cid of chamberList) {
          const payload = {
            councilor_ids: json.councilorIds,
            active_organization_id: orgId,
            active_surface: pathname || "/dashboard",
            last_seen_at: json.lastSeenAt || new Date().toISOString(),
          };
          const existing = presenceChannels.get(cid);
          if (existing) {
            void existing.track(payload);
            continue;
          }
          const ch = supabase.channel(`chamber-online:${cid}`, {
            config: { presence: { key: json.councilorIds.join(",") } },
          });
          presenceChannels.set(cid, ch);
          ch.subscribe((status) => {
            if (status === "SUBSCRIBED" && !cancelled) {
              void ch.track(payload);
            }
          });
        }
      } catch {
        // Silencioso para não interromper navegação
      }
    }

    void sendHeartbeat();
    const interval = setInterval(() => {
      void sendHeartbeat();
    }, 45000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void sendHeartbeat();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const ch of presenceChannels.values()) {
        void supabase.removeChannel(ch);
      }
      presenceChannels.clear();
    };
  }, [orgId, pathname, isTenantSuspended, sidebarChamberId]);

  useEffect(() => {
    if (!orgId) {
      setNotifications([]);
      return;
    }

    const storageKey = `gabinete360_read_notifs_${orgId}`;
    let storedRead: string[] = [];
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) storedRead = JSON.parse(raw);
    } catch {
      storedRead = [];
    }
    setReadIds(storedRead);

    let cancelled = false;

    async function loadNotifications() {
      try {
        const supabase = createClient();
        const now = new Date();
        const next48h = new Date(now.getTime() + 48 * 60 * 60 * 1000);

        const [demandsRes, agendaRes, tasksRes] = await Promise.all([
          supabase
            .from("demands")
            .select("id, title, priority, status, created_at")
            .eq("organization_id", orgId)
            .in("status", ["received", "triage"])
            .order("created_at", { ascending: false })
            .limit(4),
          supabase
            .from("agenda_events")
            .select("id, title, starts_at, status")
            .eq("organization_id", orgId)
            .gte("starts_at", now.toISOString())
            .lte("starts_at", next48h.toISOString())
            .neq("status", "cancelled")
            .order("starts_at", { ascending: true })
            .limit(3),
          supabase
            .from("tasks")
            .select("id, title, priority, status, due_at")
            .eq("organization_id", orgId)
            .neq("status", "done")
            .order("created_at", { ascending: false })
            .limit(3),
        ]);

        if (cancelled) return;

        const items: AppNotification[] = [];

        for (const d of demandsRes.data ?? []) {
          const isUrgent = d.priority === "urgent" || d.priority === "high";
          items.push({
            id: `demand-${d.id}`,
            category: "demand",
            title: isUrgent ? `Demanda prioritária: ${d.title}` : `Novo atendimento: ${d.title}`,
            description:
              d.status === "received"
                ? "Aguardando triagem inicial da equipe."
                : "Em triagem no fluxo de atendimento.",
            href: "/demandas",
            timeLabel: new Date(d.created_at).toLocaleDateString("pt-BR"),
            unread: !storedRead.includes(`demand-${d.id}`),
          });
        }

        for (const evt of agendaRes.data ?? []) {
          items.push({
            id: `agenda-${evt.id}`,
            category: "agenda",
            title: `Agenda próxima: ${evt.title}`,
            description: "Compromisso previsto nas próximas 48 horas.",
            href: "/agenda",
            timeLabel: new Date(evt.starts_at).toLocaleString("pt-BR", {
              day: "2-digit",
              month: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            }),
            unread: !storedRead.includes(`agenda-${evt.id}`),
          });
        }

        for (const t of tasksRes.data ?? []) {
          items.push({
            id: `task-${t.id}`,
            category: "legislative",
            title: `Tarefa pendente: ${t.title}`,
            description: t.due_at
              ? `Prazo: ${new Date(t.due_at).toLocaleDateString("pt-BR")}`
              : "Aguardando conclusão da equipe.",
            href: "/tarefas",
            unread: !storedRead.includes(`task-${t.id}`),
          });
        }

        setNotifications(items);
      } catch {
        // Silencia falhas transitórias de rede nas notificações para não bloquear navegação
      }
    }

    loadNotifications();

    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const markNotificationsAsRead = useCallback(
    (ids: string[]) => {
      if (!organization?.id || ids.length === 0) return;
      const merged = Array.from(new Set([...readIds, ...ids]));
      setReadIds(merged);
      setNotifications((prev) =>
        prev.map((n) => (ids.includes(n.id) ? { ...n, unread: false } : n))
      );
      try {
        localStorage.setItem(`gabinete360_read_notifs_${organization.id}`, JSON.stringify(merged));
      } catch {
        // Ignora indisponibilidade de storage
      }
    },
    [organization?.id, readIds]
  );

  const isRouteActive = (routePath: string) => {
    if (routePath === "/" || routePath === "/dashboard") {
      return pathname === "/" || pathname === "/dashboard";
    }
    return pathname.startsWith(routePath);
  };

  const resolveRouteModuleKey = (currentPath: string): string | null => {
    if (currentPath.startsWith("/demandas")) return "demands";
    if (currentPath.startsWith("/cidadaos")) return "crm";
    if (currentPath.startsWith("/agenda")) return "agenda";
    if (currentPath.startsWith("/tarefas") || currentPath.startsWith("/equipe")) return "team";
    if (
      currentPath.startsWith("/legislativo") ||
      currentPath.startsWith("/plenario") ||
      currentPath.startsWith("/normas")
    ) {
      return "legislative";
    }
    if (currentPath.startsWith("/fiscalizacao")) return "inspections";
    if (currentPath.startsWith("/participacao")) return "participation";
    if (currentPath.startsWith("/denuncias")) return "reports_vault";
    if (currentPath.startsWith("/ia")) return "assistive_ai";
    return null;
  };

  const activeRouteModule = resolveRouteModuleKey(pathname);
  const isRouteBlocked =
    !isLoading &&
    Boolean(organization) &&
    entitlementsConfigured &&
    Boolean(activeRouteModule) &&
    !isModuleEnabled(activeRouteModule!);

  const rawNavGroups: Array<{ label: string; items: Array<NavGroup["items"][number] & { moduleKey?: string }> }> = [
    {
      label: "Core do Mandato",
      items: [
        {
          label: "Dashboard",
          href: "/dashboard",
          icon: <LayoutDashboard className="h-4 w-4" />,
          active: isRouteActive("/"),
          onClick: () => router.push("/"),
        },
        {
          label: "Atendimentos",
          href: "/demandas",
          moduleKey: "demands",
          icon: <Inbox className="h-4 w-4" />,
          active: isRouteActive("/demandas"),
          onClick: () => router.push("/demandas"),
        },
        {
          label: "CRM de Cidadãos",
          href: "/cidadaos",
          moduleKey: "crm",
          icon: <Users className="h-4 w-4" />,
          active: isRouteActive("/cidadaos"),
          onClick: () => router.push("/cidadaos"),
        },
        {
          label: "Agenda Parlamentar",
          href: "/agenda",
          moduleKey: "agenda",
          icon: <Calendar className="h-4 w-4" />,
          active: isRouteActive("/agenda"),
          onClick: () => router.push("/agenda"),
        },
        {
          label: "Tarefas da Equipe",
          href: "/tarefas",
          moduleKey: "team",
          icon: <CheckSquare className="h-4 w-4" />,
          active: isRouteActive("/tarefas"),
          onClick: () => router.push("/tarefas"),
        },
      ],
    },
    {
      label: "Gestão do Gabinete",
      items: [
        {
          label: "Equipe do Mandato",
          href: "/equipe",
          moduleKey: "team",
          icon: <UserCheck className="h-4 w-4" />,
          active: isRouteActive("/equipe"),
          onClick: () => router.push("/equipe"),
        },
        {
          label: "Perfil & Portal Público",
          href: "/configuracoes",
          icon: <Settings className="h-4 w-4" />,
          active: isRouteActive("/configuracoes"),
          onClick: () => router.push("/configuracoes"),
        },
      ],
    },
    {
      label: "Atuação Parlamentar",
      items: [
        {
          label: "Gestão Legislativa",
          href: "/legislativo",
          moduleKey: "legislative",
          icon: <FileSpreadsheet className="h-4 w-4" />,
          active:
            isRouteActive("/legislativo") &&
            !isRouteActive("/legislativo/vereadores") &&
            !isRouteActive("/legislativo/importar-pdf") &&
            !isRouteActive("/legislativo/plenario") &&
            !isRouteActive("/legislativo/livros") &&
            !isRouteActive("/legislativo/historico") &&
            !isRouteActive("/legislativo/modelos") &&
            !isRouteActive("/legislativo/emendas") &&
            !isRouteActive("/legislativo/prazos") &&
            !isRouteActive("/legislativo/destinatarios") &&
            !isRouteActive("/legislativo/protocolos"),
          onClick: () => router.push("/legislativo"),
        },
        {
          label: "Plenário & Telões",
          href: "/legislativo/plenario",
          moduleKey: "legislative",
          icon: <Tv2 className="h-4 w-4" />,
          active: isRouteActive("/legislativo/plenario"),
          onClick: () => router.push("/legislativo/plenario"),
        },
        ...(sidebarChamberSlug
          ? [
              {
                label: "Telão Principal (TV)",
                href: `/painel/${sidebarChamberSlug}/principal`,
                moduleKey: "legislative",
                icon: <Tv2 className="h-4 w-4" />,
                active: isRouteActive(`/painel/${sidebarChamberSlug}/principal`),
                onClick: () => window.open(`/painel/${sidebarChamberSlug}/principal`, "_blank", "noopener,noreferrer"),
              },
              {
                label: "Telão Suporte",
                href: `/painel/${sidebarChamberSlug}/suporte`,
                moduleKey: "legislative",
                icon: <Monitor className="h-4 w-4" />,
                active: isRouteActive(`/painel/${sidebarChamberSlug}/suporte`),
                onClick: () => window.open(`/painel/${sidebarChamberSlug}/suporte`, "_blank", "noopener,noreferrer"),
              },
            ]
          : []),
        {
          label: "Histórico & Memória",
          href: "/legislativo/historico",
          moduleKey: "legislative",
          icon: <History className="h-4 w-4" />,
          active: isRouteActive("/legislativo/historico"),
          onClick: () => router.push("/legislativo/historico"),
        },
        {
          label: "Livros & Autógrafos",
          href: "/legislativo/livros",
          moduleKey: "legislative",
          icon: <BookMarked className="h-4 w-4" />,
          active: isRouteActive("/legislativo/livros"),
          onClick: () => router.push("/legislativo/livros"),
        },
        {
          label: "Terminal de Votação",
          href: "/plenario/votar",
          moduleKey: "legislative",
          icon: <Vote className="h-4 w-4" />,
          active: isRouteActive("/plenario/votar"),
          onClick: () => router.push("/plenario/votar"),
        },
        {
          label: "Modelos & Redação",
          href: "/legislativo/modelos",
          moduleKey: "legislative",
          icon: <FileText className="h-4 w-4" />,
          active: isRouteActive("/legislativo/modelos"),
          onClick: () => router.push("/legislativo/modelos"),
        },
        {
          label: "Importar PDF (IA)",
          href: "/legislativo/importar-pdf",
          moduleKey: "legislative",
          icon: <FileUp className="h-4 w-4" />,
          active: isRouteActive("/legislativo/importar-pdf"),
          onClick: () => router.push("/legislativo/importar-pdf"),
        },
        {
          label: "Emendas Impositivas",
          href: "/legislativo/emendas",
          moduleKey: "legislative",
          icon: <Coins className="h-4 w-4" />,
          active: isRouteActive("/legislativo/emendas"),
          onClick: () => router.push("/legislativo/emendas"),
        },
        {
          label: "Prazos Regimentais",
          href: "/legislativo/prazos",
          moduleKey: "legislative",
          icon: <Clock className="h-4 w-4" />,
          active: isRouteActive("/legislativo/prazos"),
          onClick: () => router.push("/legislativo/prazos"),
        },
        {
          label: "Protocolos",
          href: "/legislativo/protocolos",
          moduleKey: "legislative",
          icon: <FileCheck2 className="h-4 w-4" />,
          active: isRouteActive("/legislativo/protocolos"),
          onClick: () => router.push("/legislativo/protocolos"),
        },
        {
          label: "Destinatários",
          href: "/legislativo/destinatarios",
          moduleKey: "legislative",
          icon: <Send className="h-4 w-4" />,
          active: isRouteActive("/legislativo/destinatarios"),
          onClick: () => router.push("/legislativo/destinatarios"),
        },
        {
          label: "Vereadores & Mesa",
          href: "/legislativo/vereadores",
          moduleKey: "legislative",
          icon: <UserCheck className="h-4 w-4" />,
          active: isRouteActive("/legislativo/vereadores"),
          onClick: () => router.push("/legislativo/vereadores"),
        },
        {
          label: "LOM & Regimento",
          href: "/normas",
          moduleKey: "legislative",
          icon: <BookOpen className="h-4 w-4" />,
          active: isRouteActive("/normas"),
          onClick: () => router.push("/normas"),
        },
        {
          label: "Fiscalização",
          href: "/fiscalizacao",
          moduleKey: "inspections",
          icon: <Search className="h-4 w-4" />,
          active: isRouteActive("/fiscalizacao"),
          onClick: () => router.push("/fiscalizacao"),
        },
        {
          label: "Participação Popular",
          href: "/participacao",
          moduleKey: "participation",
          icon: <HelpCircle className="h-4 w-4" />,
          active: isRouteActive("/participacao"),
          onClick: () => router.push("/participacao"),
        },
        {
          label: "Canal de Denúncias",
          href: "/denuncias",
          moduleKey: "reports_vault",
          icon: <Shield className="h-4 w-4" />,
          active: isRouteActive("/denuncias"),
          onClick: () => router.push("/denuncias"),
        },
      ],
    },
    {
      label: "Inteligência Artificial",
      items: [
        {
          label: "IA Assistiva",
          href: "/ia",
          moduleKey: "assistive_ai",
          icon: <Sparkles className="h-4 w-4" />,
          active: isRouteActive("/ia"),
          onClick: () => router.push("/ia"),
        },
      ],
    },
    {
      label: "Transparência & Cidadão",
      items: [
        {
          label: "Portal Público do Mandato",
          href: parliamentaryProfile?.portal_slug
            ? `/portal/${parliamentaryProfile.portal_slug}`
            : "/portal",
          icon: <Globe className="h-4 w-4" />,
          active: isRouteActive("/portal"),
          onClick: () =>
            router.push(
              parliamentaryProfile?.portal_slug
                ? `/portal/${parliamentaryProfile.portal_slug}`
                : "/portal"
            ),
        },
      ],
    },
  ];

  const navGroups: NavGroup[] = rawNavGroups
    .map((group) => ({
      label: group.label,
      items: group.items
        .filter((item) => !item.moduleKey || isModuleEnabled(item.moduleKey))
        .map(({ moduleKey: _mk, ...rest }) => rest),
    }))
    .filter((group) => group.items.length > 0);

  const defaultBreadcrumbs: BreadcrumbCrumb[] = breadcrumbs || [
    { label: "Início", href: "/" },
    { label: "Gabinete Operacional", current: true },
  ];

  const waitingForInitialOrg = isLoading || (!organization && !loadError);

  const resolvedUserName =
    profile?.display_name ||
    parliamentaryProfile?.legislator_name ||
    organization?.parliamentarian_name ||
    (waitingForInitialOrg ? "Carregando..." : "Usuário");

  const resolvedUserRole =
    profile?.institutional_role ||
    profile?.role_title ||
    (parliamentaryProfile?.legislature_number
      ? `Vereador (${parliamentaryProfile.legislature_number})`
      : role
        ? MEMBERSHIP_ROLE_LABELS[role] || "Membro da Equipe"
        : waitingForInitialOrg
          ? "Sincronizando perfil..."
          : "Membro da Equipe");

  return (
    <AppShell
      brandTitle="Gabinete 360°"
      brandSubtitle="DM IA STUDIO"
      logoNode={
        <div className="flex items-center gap-2.5 min-w-0">
          <Image
            src="/icon.svg"
            alt="Gabinete 360°"
            width={36}
            height={36}
            className="h-9 w-9 shrink-0 rounded-xl object-contain shadow-xs"
          />
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1 leading-none">
              <span className="font-heading text-sm font-extrabold tracking-tight text-ink">
                GABINETE
              </span>
              <span className="font-heading text-sm font-black text-tag-greenText">
                360°
              </span>
            </div>
            <span className="text-[9px] font-bold uppercase tracking-wider text-muted mt-0.5">
              DM IA STUDIO
            </span>
          </div>
        </div>
      }
      orgName={organization?.name || (isLoading ? "Carregando gabinete..." : "Gabinete")}
      orgSubtitle={
        organization?.kind === "chamber"
          ? "Câmara Municipal Controladora"
          : organization?.parent_chamber_org_id
            ? `${organization.municipality || "Câmara"} · Vinculado à Câmara`
            : organization?.municipality
              ? `${organization.municipality} · ${organization.state}`
              : "Mandato Parlamentar"
      }
      orgInitials={organization?.name?.substring(0, 2).toUpperCase() || "G3"}
      userName={resolvedUserName}
      userRole={resolvedUserRole}
      userAvatarSrc={
        profile?.avatar_path ||
        parliamentaryProfile?.avatar_url ||
        organization?.avatar_url ||
        undefined
      }
      userInitials={
        resolvedUserName && resolvedUserName !== "Carregando..."
          ? resolvedUserName.substring(0, 2).toUpperCase()
          : "G3"
      }
      navGroups={navGroups}
      breadcrumbs={defaultBreadcrumbs}
      onBreadcrumbClick={(crumb) => {
        if (crumb.href) router.push(crumb.href);
      }}
      notifications={notifications}
      onNotificationItemClick={(item) => {
        markNotificationsAsRead([item.id]);
        if (item.href) router.push(item.href);
      }}
      onMarkAllNotificationsRead={() => {
        markNotificationsAsRead(notifications.map((n) => n.id));
      }}
      showDemoWatermark={false}
      onLogoutClick={async () => {
        try {
          await signOut();
        } finally {
          window.location.assign("/login");
        }
      }}
      onProfileClick={() => {
        router.push("/configuracoes");
      }}
      topbarSearch={
        orgId ? (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              className="lg:hidden inline-flex h-[44px] w-[44px] min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-line bg-card text-muted hover:text-ink hover:border-green/40 transition-colors"
              aria-label="Abrir busca global"
              title="Buscar no gabinete"
            >
              <Search className="h-4 w-4" />
            </button>
            <div className="relative hidden lg:block w-44 xl:w-56">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={globalQuery}
                  onFocus={() => {
                    if (searchResults) setSearchOpen(true);
                  }}
                  onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  placeholder="Buscar demandas, cidadãos..."
                  aria-label="Busca global do gabinete"
                  className="h-8 w-full rounded-full border border-line bg-paper/70 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-green focus:outline-none"
                />
              </div>
              {searchOpen && globalQuery.trim().length >= 2 && (
                <div className="absolute right-0 mt-1.5 w-80 rounded-xl border border-line bg-card shadow-floating z-50 p-2 text-xs space-y-2 max-h-80 overflow-y-auto">
                  {searching ? (
                    <div className="p-2 text-muted text-center">Buscando no gabinete...</div>
                  ) : searchResults ? (
                    <>
                      {searchResults.demands.length === 0 &&
                      searchResults.citizens.length === 0 &&
                      searchResults.legislative.length === 0 ? (
                        <div className="p-2 text-muted text-center">
                          Nenhum resultado para &ldquo;{globalQuery}&rdquo;.
                        </div>
                      ) : (
                        <>
                          {searchResults.demands.length > 0 && (
                            <div>
                              <div className="px-2 py-0.5 text-[10px] font-bold uppercase text-muted">
                                Demandas
                              </div>
                              {searchResults.demands.map((d) => (
                                <button
                                  key={d.id}
                                  type="button"
                                  onMouseDown={() => router.push("/demandas")}
                                  className="w-full text-left px-2 py-1.5 rounded hover:bg-mint/30 text-ink truncate block cursor-pointer"
                                >
                                  <span className="font-mono text-[10px] text-green mr-1">{d.protocol}</span>
                                  {d.title}
                                </button>
                              ))}
                            </div>
                          )}
                          {searchResults.citizens.length > 0 && (
                            <div>
                              <div className="px-2 py-0.5 text-[10px] font-bold uppercase text-muted">
                                Munícipes
                              </div>
                              {searchResults.citizens.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onMouseDown={() => router.push("/cidadaos")}
                                  className="w-full text-left px-2 py-1.5 rounded hover:bg-mint/30 text-ink truncate block cursor-pointer"
                                >
                                  {c.name} {c.neighborhood ? `· ${c.neighborhood}` : ""}
                                </button>
                              ))}
                            </div>
                          )}
                          {searchResults.legislative.length > 0 && (
                            <div>
                              <div className="px-2 py-0.5 text-[10px] font-bold uppercase text-muted">
                                Legislativo
                              </div>
                              {searchResults.legislative.map((l) => (
                                <button
                                  key={l.id}
                                  type="button"
                                  onMouseDown={() => router.push("/legislativo")}
                                  className="w-full text-left px-2 py-1.5 rounded hover:bg-mint/30 text-ink truncate block cursor-pointer"
                                >
                                  <span className="font-mono text-[10px] text-blue mr-1">{l.number}</span>
                                  {l.title}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        ) : undefined
      }
      topbarActions={
        <div className="hidden sm:flex items-center gap-1.5 lg:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setNormLookupTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-0 lg:h-8 px-2.5 rounded-full border border-green/30 bg-mint/30 hover:bg-mint/60 text-[11px] font-semibold text-tag-greenText cursor-pointer whitespace-nowrap shrink-0"
            title="Abrir consulta rápida ao vivo da LOM e Regimento Interno (Ctrl+K)"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span>LOM / RI</span>
            <kbd className="hidden xl:inline text-[10px] px-1 py-0.5 rounded bg-card border border-line text-muted font-mono">
              Ctrl+K
            </kbd>
          </button>
          <OrganizationSwitcher />
        </div>
      }
      mobileContextBar={
        <div className="flex items-center justify-between gap-2 w-full min-w-0">
          <div className="flex-1 min-w-0">
            <OrganizationSwitcher fullWidth />
          </div>
          <button
            type="button"
            onClick={() => setNormLookupTick((t) => t + 1)}
            className="inline-flex min-h-[44px] items-center gap-1.5 px-3 rounded-lg border border-green/30 bg-mint/30 hover:bg-mint/60 text-xs font-semibold text-tag-greenText cursor-pointer whitespace-nowrap shrink-0"
            title="Abrir consulta rápida LOM e Regimento"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span>LOM / RI</span>
          </button>
        </div>
      }
      pageActions={topbarActions}
      sidebarFooter={
        <div className="rounded-md bg-paper border border-line p-2 text-center text-[10px] text-muted">
          <span className="font-semibold text-tag-greenText">Gabinete 360°</span> v1.0 MVP
          <div className="text-[9px] text-muted/80">Ambiente de Produção</div>
        </div>
      }
    >
      {jitSession?.active && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <strong>Sessão de Suporte Técnico JIT Auditada:</strong>{" "}
            <span>
              Inquilino <strong>{jitSession.tenantName}</strong> · Escopo{" "}
              <code className="font-mono">{jitSession.scope}</code> · Expira às{" "}
              {new Date(jitSession.expiresAt).toLocaleTimeString("pt-BR", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void endJitSession()}
            className="min-h-[44px] lg:min-h-[34px] shrink-0 rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            Encerrar Sessão JIT
          </button>
        </div>
      )}
      {!isLoading && isTenantSuspended ? (
        <div className="rounded-xl border border-line bg-card p-8">
          <ForbiddenState
            title="Acesso Suspenso ou Contrato Inativo"
            message={`O ambiente "${organization?.name || "selecionado"}" está com status "${tenantStatus || organization?.status || "suspenso"}" no Painel Master (Control Plane). Entre em contato com o suporte institucional ou selecione outro gabinete ativo na barra superior.`}
            backLabel="Sair da Conta"
            onBack={async () => {
              try {
                await signOut();
              } finally {
                window.location.assign("/login");
              }
            }}
          />
        </div>
      ) : isRouteBlocked ? (
        <div className="rounded-xl border border-line bg-card p-8">
          <ForbiddenState
            title="Módulo desativado no Control Plane"
            message={`O módulo correspondente à rota (${activeRouteModule}) não está habilitado para ${organization?.name || "este gabinete"}. Solicite a ativação no Painel Master.`}
            backLabel="Voltar ao Início"
            onBack={() => router.push("/")}
          />
        </div>
      ) : (
        <>
          {!pathname.startsWith("/plenario/votar") && (
            <PlenaryRollCallBanner organizationId={orgId} chamberId={sidebarChamberId} />
          )}
          {children}
        </>
      )}
      <QuickNormDrawer externalOpenSignal={normLookupTick} />
      <Modal
        isOpen={mobileSearchOpen}
        onClose={() => setMobileSearchOpen(false)}
        title="Busca Rápida no Gabinete"
        description="Pesquise demandas, munícipes e proposituras legislativas"
        size="sm"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder="Digite pelo menos 2 caracteres..."
              className="min-h-[44px] w-full rounded-lg border border-line bg-paper pl-9 pr-3 text-sm text-ink placeholder:text-muted focus:border-green focus:outline-none"
            />
          </div>
          {searching ? (
            <div className="py-4 text-center text-xs text-muted">Buscando no gabinete...</div>
          ) : globalQuery.trim().length < 2 ? (
            <div className="py-4 text-center text-xs text-muted">
              Informe protocolo, nome do cidadão ou número de propositura.
            </div>
          ) : searchResults ? (
            <div className="space-y-3 max-h-72 overflow-y-auto text-xs">
              {searchResults.demands.length === 0 &&
              searchResults.citizens.length === 0 &&
              searchResults.legislative.length === 0 ? (
                <div className="py-4 text-center text-muted">
                  Nenhum resultado para &ldquo;{globalQuery}&rdquo;.
                </div>
              ) : (
                <>
                  {searchResults.demands.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setMobileSearchOpen(false);
                        router.push("/demandas");
                      }}
                      className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-left hover:bg-mint/30"
                    >
                      <span className="truncate font-medium text-ink">{d.title}</span>
                      <span className="font-mono text-[10px] text-green shrink-0">{d.protocol}</span>
                    </button>
                  ))}
                  {searchResults.citizens.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setMobileSearchOpen(false);
                        router.push("/cidadaos");
                      }}
                      className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-left hover:bg-mint/30"
                    >
                      <span className="truncate font-medium text-ink">{c.name}</span>
                      {c.neighborhood && <span className="text-[10px] text-muted shrink-0">{c.neighborhood}</span>}
                    </button>
                  ))}
                  {searchResults.legislative.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        setMobileSearchOpen(false);
                        router.push("/legislativo");
                      }}
                      className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-left hover:bg-mint/30"
                    >
                      <span className="truncate font-medium text-ink">{l.title}</span>
                      <span className="font-mono text-[10px] text-blue shrink-0">{l.number}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          ) : null}
        </div>
      </Modal>
    </AppShell>
  );
}
