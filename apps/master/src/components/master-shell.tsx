"use client";

import React, { useState, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import {
  AppShell,
  Badge,
  type BreadcrumbCrumb,
  type AppNotification,
} from "@gabinete360/ui";
import {
  LayoutDashboard,
  Users,
  Building2,
  Package,
  ShieldCheck,
  Cpu,
  Activity,
  FileText,
  LifeBuoy,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import { adminSignOut } from "../lib/auth/actions";
import { useMasterAdmin } from "../lib/auth/context";

const MASTER_ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Administrador",
  platform_super_admin: "Super Administrador",
  platform_security_admin: "Admin de Segurança",
  platform_ops: "Operações da Plataforma",
  platform_operations: "Operações da Plataforma",
  platform_support: "Suporte Nível 2",
  platform_viewer: "Auditor / Leitura",
  platform_auditor: "Auditor / Leitura",
};

export interface MasterShellProps {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
  badgeText?: string;
  breadcrumbs?: BreadcrumbCrumb[];
  actions?: React.ReactNode;
}

export function MasterShell({
  children,
  title,
  subtitle,
  badgeText = "Infraestrutura Operacional",
  breadcrumbs,
  actions,
}: MasterShellProps) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const { admin, mfaVerified, shellStats } = useMasterAdmin();
  const [readIds, setReadIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("gabinete360_master_read_notifs");
      if (raw) setReadIds(JSON.parse(raw));
    } catch {
      // Ignora erro de storage
    }
  }, []);

  const masterNotifications: AppNotification[] = [];
  if ((shellStats?.pendingJitCount ?? 0) > 0) {
    masterNotifications.push({
      id: `master-jit-${shellStats?.pendingJitCount}`,
      category: "system",
      title: `${shellStats?.pendingJitCount} solicitação(ões) JIT pendente(s)`,
      description: "Há requisições de suporte temporário aguardando segunda aprovação (4-olhos).",
      href: "/suporte",
      timeLabel: "Agora",
      unread: !readIds.includes(`master-jit-${shellStats?.pendingJitCount}`),
    });
  }
  if ((shellStats?.openIncidentsCount ?? 0) > 0) {
    masterNotifications.push({
      id: `master-inc-${shellStats?.openIncidentsCount}`,
      category: "system",
      title: `${shellStats?.openIncidentsCount} incidente(s) ativo(s)`,
      description: "Verifique a telemetria e planos de mitigação no Control Plane.",
      href: "/monitoramento",
      timeLabel: "Ativo",
      unread: !readIds.includes(`master-inc-${shellStats?.openIncidentsCount}`),
    });
  }
  if ((shellStats?.activeJobsCount ?? 0) > 0) {
    masterNotifications.push({
      id: `master-jobs-${shellStats?.activeJobsCount}`,
      category: "system",
      title: `${shellStats?.activeJobsCount} job(s) de provisionamento em andamento`,
      description: "Acompanhe os pipelines e etapas de isolamento na fila do Control Plane.",
      href: "/provisionamento",
      timeLabel: "Fila",
      unread: !readIds.includes(`master-jobs-${shellStats?.activeJobsCount}`),
    });
  }
  if (masterNotifications.length === 0) {
    masterNotifications.push({
      id: "master-health-ok",
      category: "system",
      title: "Control Plane Operacional",
      description: "Nenhum incidente crítico ou fila pendente no momento.",
      href: "/monitoramento",
      timeLabel: "Agora",
      unread: !readIds.includes("master-health-ok"),
    });
  }

  const markMasterNotificationsRead = (ids: string[]) => {
    const merged = Array.from(new Set([...readIds, ...ids]));
    setReadIds(merged);
    try {
      localStorage.setItem("gabinete360_master_read_notifs", JSON.stringify(merged));
    } catch {
      // Ignora erro de storage
    }
  };

  const isCurrent = (path: string) => {
    if (path === "/" || path === "/dashboard") {
      return pathname === "/" || pathname === "/dashboard";
    }
    return pathname.startsWith(path);
  };

  const navGroups = [
    {
      label: "Control Plane",
      items: [
        {
          label: "Dashboard Master",
          icon: <LayoutDashboard className="h-4 w-4" />,
          active: isCurrent("/"),
          onClick: () => router.push("/"),
        },
        {
          label: "Central de Controle",
          icon: <SlidersHorizontal className="h-4 w-4" />,
          active: isCurrent("/controle"),
          badge: "PIX/ID",
          onClick: () => router.push("/controle"),
        },
        {
          label: "Gestão de Clientes",
          icon: <Users className="h-4 w-4" />,
          active: isCurrent("/clientes"),
          badge: shellStats ? String(shellStats.tenantsCount) : undefined,
          onClick: () => router.push("/clientes"),
        },
        {
          label: "Organizações",
          icon: <Building2 className="h-4 w-4" />,
          active: isCurrent("/organizacoes"),
          badge: shellStats ? String(shellStats.orgsCount) : undefined,
          onClick: () => router.push("/organizacoes"),
        },
        {
          label: "Planos & Módulos",
          icon: <Package className="h-4 w-4" />,
          active: isCurrent("/planos"),
          onClick: () => router.push("/planos"),
        },
      ],
    },
    {
      label: "Governança & Segurança",
      items: [
        {
          label: "Administradores (MFA)",
          icon: <ShieldCheck className="h-4 w-4" />,
          active: isCurrent("/administradores"),
          badge: shellStats ? String(shellStats.activeAdminsCount) : "MFA",
          onClick: () => router.push("/administradores"),
        },
        {
          label: "Provisionamento",
          icon: <Cpu className="h-4 w-4" />,
          active: isCurrent("/provisionamento"),
          badge:
            shellStats && shellStats.activeJobsCount > 0
              ? `${shellStats.activeJobsCount} ativ.`
              : undefined,
          onClick: () => router.push("/provisionamento"),
        },
        {
          label: "Monitoramento",
          icon: <Activity className="h-4 w-4" />,
          active: isCurrent("/monitoramento"),
          badge:
            shellStats && shellStats.openIncidentsCount > 0
              ? `${shellStats.openIncidentsCount} incid.`
              : "Online",
          onClick: () => router.push("/monitoramento"),
        },
        {
          label: "Auditoria & Logs",
          icon: <FileText className="h-4 w-4" />,
          active: isCurrent("/auditoria"),
          onClick: () => router.push("/auditoria"),
        },
        {
          label: "Suporte & Acesso JIT",
          icon: <LifeBuoy className="h-4 w-4" />,
          active: isCurrent("/suporte"),
          badge:
            shellStats && shellStats.pendingJitCount > 0
              ? `${shellStats.pendingJitCount} pend.`
              : undefined,
          onClick: () => router.push("/suporte"),
        },
        {
          label: "Configurações Globais",
          icon: <Settings className="h-4 w-4" />,
          active: isCurrent("/configuracoes"),
          onClick: () => router.push("/configuracoes"),
        },
      ],
    },
  ];

  const defaultBreadcrumbs: BreadcrumbCrumb[] = [
    { label: "Master", href: "/" },
    { label: title || "Visão Geral", current: true },
  ];

  const displayName = admin?.display_name || "Operador Master";
  const roleLabel = MASTER_ROLE_LABELS[admin?.primaryRole || "super_admin"] || "Platform Admin";
  const computedInitials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "DM";

  return (
    <AppShell
      brandTitle="DM IA Studio"
      brandSubtitle="CONTROL PLANE"
      logoText="DM"
      userName={displayName}
      userRole={`${roleLabel} · ${mfaVerified ? "MFA AAL2 Ativo" : "AAL1"}`}
      userInitials={computedInitials}
      navGroups={navGroups}
      breadcrumbs={breadcrumbs || defaultBreadcrumbs}
      onBreadcrumbClick={(crumb) => {
        if (crumb.href) router.push(crumb.href);
      }}
      notifications={masterNotifications}
      notificationsEmptyText="Tudo operacional no Control Plane"
      onNotificationItemClick={(item) => {
        markMasterNotificationsRead([item.id]);
        if (item.href) router.push(item.href);
      }}
      onMarkAllNotificationsRead={() => {
        markMasterNotificationsRead(masterNotifications.map((n) => n.id));
      }}
      topbarActions={
        <button
          type="button"
          onClick={() => {
            sessionStorage.removeItem("gabinete360_superuser_panel_choice");
            window.location.href = "/master?selectPanel=1";
          }}
          className="inline-flex min-h-[44px] lg:min-h-[34px] items-center px-2.5 py-1 text-xs font-semibold rounded-lg border border-line bg-paper text-ink hover:bg-mint hover:text-green transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Trocar Painel
        </button>
      }
      pageActions={actions}
      showDemoWatermark={false}
      onLogoutClick={async () => {
        await adminSignOut();
      }}
      onProfileClick={() => {
        router.push("/configuracoes");
      }}
    >
      <div className="space-y-6">
        {title && (
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-green">
                  Painel Master DM IA Studio
                </span>
              </div>
              <h1 className="mt-1 font-heading text-2xl md:text-3xl font-extrabold tracking-tight text-ink">
                {title}
              </h1>
              {subtitle && (
                <p className="text-xs md:text-sm text-muted">{subtitle}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="green" dot>
                {badgeText}
              </Badge>
            </div>
          </div>
        )}
        {children}
      </div>
    </AppShell>
  );
}
