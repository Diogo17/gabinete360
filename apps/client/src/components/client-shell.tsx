"use client";

import React, { useEffect, useState, useCallback } from "react";
import Image from "next/image";
import { useRouter, usePathname } from "next/navigation";
import { useOrganization } from "../lib/tenant/context";
import { OrganizationSwitcher } from "./org-switcher";
import { signOut } from "../lib/auth/actions";
import { createClient } from "../lib/supabase/client";
import { AppShell } from "@gabinete360/ui";
import type { BreadcrumbCrumb, NavGroup, AppNotification } from "@gabinete360/ui";
import {
  LayoutDashboard,
  Inbox,
  Users,
  Calendar,
  CheckSquare,
  FileSpreadsheet,
  Search,
  MessageCircle,
  Sparkles,
  Shield,
  HelpCircle,
  UserCheck,
  Globe,
  Settings,
} from "lucide-react";

const MEMBERSHIP_ROLE_LABELS: Record<string, string> = {
  parliamentarian: "Parlamentar",
  chief_of_staff: "Chefe de Gabinete",
  advisor: "Assessor(a) Parlamentar",
  owner: "Titular do Gabinete",
  admin: "Administrador(a)",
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
  const { organization, profile, parliamentaryProfile, role, isLoading, loadError } = useOrganization();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);

  const orgId = organization?.id;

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

  const navGroups: NavGroup[] = [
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
          icon: <Inbox className="h-4 w-4" />,
          active: isRouteActive("/demandas"),
          onClick: () => router.push("/demandas"),
        },
        {
          label: "CRM de Cidadãos",
          href: "/cidadaos",
          icon: <Users className="h-4 w-4" />,
          active: isRouteActive("/cidadaos"),
          onClick: () => router.push("/cidadaos"),
        },
        {
          label: "Agenda Parlamentar",
          href: "/agenda",
          icon: <Calendar className="h-4 w-4" />,
          active: isRouteActive("/agenda"),
          onClick: () => router.push("/agenda"),
        },
        {
          label: "Tarefas da Equipe",
          href: "/tarefas",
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
          icon: <FileSpreadsheet className="h-4 w-4" />,
          active: isRouteActive("/legislativo"),
          onClick: () => router.push("/legislativo"),
        },
        {
          label: "Fiscalização",
          href: "/fiscalizacao",
          icon: <Search className="h-4 w-4" />,
          active: isRouteActive("/fiscalizacao"),
          onClick: () => router.push("/fiscalizacao"),
        },
        {
          label: "Participação Popular",
          href: "/participacao",
          icon: <HelpCircle className="h-4 w-4" />,
          active: isRouteActive("/participacao"),
          onClick: () => router.push("/participacao"),
        },
        {
          label: "Canal de Denúncias",
          href: "/denuncias",
          icon: <Shield className="h-4 w-4" />,
          active: isRouteActive("/denuncias"),
          onClick: () => router.push("/denuncias"),
        },
      ],
    },
    {
      label: "Comunicação & IA",
      items: [
        {
          label: "WhatsApp Inbox",
          href: "/whatsapp",
          icon: <MessageCircle className="h-4 w-4" />,
          active: isRouteActive("/whatsapp"),
          onClick: () => router.push("/whatsapp"),
        },
        {
          label: "IA Assistiva",
          href: "/ia",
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
          ? "Câmara Municipal"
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
        await signOut();
      }}
      onProfileClick={() => {
        router.push("/configuracoes");
      }}
      topbarActions={
        <div className="flex items-center gap-2">
          <OrganizationSwitcher />
          {topbarActions}
        </div>
      }
      sidebarFooter={
        <div className="rounded-md bg-paper border border-line p-2 text-center text-[10px] text-muted">
          <span className="font-semibold text-tag-greenText">Gabinete 360°</span> v1.0 MVP
          <div className="text-[9px] text-muted/80">Ambiente de Produção</div>
        </div>
      }
    >
      {children}
    </AppShell>
  );
}
