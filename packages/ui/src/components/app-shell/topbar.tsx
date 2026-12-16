"use client";

import * as React from "react";
import { Bell, Menu, Sun, Moon, LogOut, CheckCheck, Inbox, Calendar, FileText, Info } from "lucide-react";
import { cn } from "../../lib/utils";
import { Avatar } from "../avatar";
import { DemoWatermark } from "../demo-watermark";

export interface BreadcrumbCrumb {
  label: string;
  href?: string;
  current?: boolean;
}

export interface AppNotification {
  id: string;
  title: string;
  description?: string;
  href?: string;
  timeLabel?: string;
  unread?: boolean;
  category?: "demand" | "agenda" | "legislative" | "system";
}

export interface TopbarProps extends React.HTMLAttributes<HTMLElement> {
  breadcrumbs?: BreadcrumbCrumb[];
  userName?: string;
  userRole?: string;
  userAvatarSrc?: string;
  userInitials?: string;
  notificationCount?: number;
  notifications?: AppNotification[];
  notificationsEmptyText?: string;
  onNotificationClick?: () => void;
  onNotificationItemClick?: (notification: AppNotification) => void;
  onMarkAllNotificationsRead?: () => void;
  onMobileMenuClick?: () => void;
  onLogoutClick?: () => void;
  onProfileClick?: () => void;
  onBreadcrumbClick?: (crumb: BreadcrumbCrumb) => void;
  searchSlot?: React.ReactNode;
  actions?: React.ReactNode;
  showDemoWatermark?: boolean;
}

export const Topbar = React.forwardRef<HTMLElement, TopbarProps>(
  (
    {
      className,
      breadcrumbs = [],
      userName = "Usuário",
      userRole,
      userAvatarSrc,
      userInitials = "US",
      notificationCount = 0,
      notifications,
      notificationsEmptyText = "Tudo em dia no gabinete",
      onNotificationClick,
      onNotificationItemClick,
      onMarkAllNotificationsRead,
      onMobileMenuClick,
      onLogoutClick,
      onProfileClick,
      onBreadcrumbClick,
      searchSlot,
      actions,
      showDemoWatermark = true,
      ...props
    },
    ref
  ) => {
    const [isDark, setIsDark] = React.useState(false);
    const [notifOpen, setNotifOpen] = React.useState(false);
    const notifRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
      const saved = localStorage.getItem("gabinete360_theme");
      if (saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
        setIsDark(true);
        document.documentElement.classList.add("dark");
        document.documentElement.setAttribute("data-theme", "dark");
      } else {
        setIsDark(false);
        document.documentElement.classList.remove("dark");
        document.documentElement.setAttribute("data-theme", "light");
      }
    }, []);

    React.useEffect(() => {
      if (!notifOpen) return;
      const handleOutside = (e: MouseEvent) => {
        if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
          setNotifOpen(false);
        }
      };
      const handleEscape = (e: KeyboardEvent) => {
        if (e.key === "Escape") setNotifOpen(false);
      };
      document.addEventListener("mousedown", handleOutside);
      window.addEventListener("keydown", handleEscape);
      return () => {
        document.removeEventListener("mousedown", handleOutside);
        window.removeEventListener("keydown", handleEscape);
      };
    }, [notifOpen]);

    const toggleTheme = () => {
      if (isDark) {
        setIsDark(false);
        document.documentElement.classList.remove("dark");
        document.documentElement.setAttribute("data-theme", "light");
        localStorage.setItem("gabinete360_theme", "light");
      } else {
        setIsDark(true);
        document.documentElement.classList.add("dark");
        document.documentElement.setAttribute("data-theme", "dark");
        localStorage.setItem("gabinete360_theme", "dark");
      }
    };

    const effectiveCount = notifications
      ? notifications.filter((n) => n.unread !== false).length
      : notificationCount;

    const getCategoryIcon = (category?: AppNotification["category"]) => {
      switch (category) {
        case "demand":
          return <Inbox className="h-3.5 w-3.5 text-tag-greenText" />;
        case "agenda":
          return <Calendar className="h-3.5 w-3.5 text-tag-blueText" />;
        case "legislative":
          return <FileText className="h-3.5 w-3.5 text-tag-amberText" />;
        default:
          return <Info className="h-3.5 w-3.5 text-muted" />;
      }
    };

    return (
      <header
        ref={ref}
        className={cn(
          "sticky top-0 z-30 flex min-h-[3.5rem] md:min-h-[4rem] w-full max-w-full shrink-0 items-center justify-between gap-2 border-b border-line bg-card/95 px-2.5 sm:px-4 md:px-6 py-1 backdrop-blur-xs select-none transition-all",
          className
        )}
        {...props}
      >
        {/* Left: Mobile/Tablet hamburger + Breadcrumbs */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
          {onMobileMenuClick && (
            <button
              type="button"
              onClick={onMobileMenuClick}
              className="lg:hidden inline-flex h-[44px] w-[44px] min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-muted-bg transition-colors"
              aria-label="Abrir menu lateral"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}

          {breadcrumbs.length > 0 && (
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 sm:gap-2 text-xs min-w-0 flex-1 overflow-hidden">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={idx}>
                    {idx > 0 && <span className="hidden sm:inline text-muted/60 shrink-0">/</span>}
                    {crumb.href && !crumb.current ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (onBreadcrumbClick) {
                            onBreadcrumbClick(crumb);
                          } else if (crumb.href) {
                            window.location.assign(crumb.href);
                          }
                        }}
                        className={cn(
                          "truncate font-medium text-xs text-muted hover:text-foreground transition-colors cursor-pointer",
                          isLast ? "inline min-w-0" : "hidden sm:inline min-w-0"
                        )}
                      >
                        {crumb.label}
                      </button>
                    ) : (
                      <span
                        className={cn(
                          "truncate font-medium text-xs min-w-0",
                          crumb.current ? "font-bold text-foreground" : "text-muted",
                          isLast ? "inline" : "hidden sm:inline"
                        )}
                      >
                        {crumb.label}
                      </span>
                    )}
                  </React.Fragment>
                );
              })}
            </nav>
          )}
        </div>

        {/* Right: Global Search, Actions, Demo Watermark, Theme Toggle, Notifications, Profile */}
        <div className="flex items-center gap-1 sm:gap-2 min-w-0 shrink-0">
          {searchSlot}
          {showDemoWatermark && (
            <div className="hidden md:block">
              <DemoWatermark size="sm" />
            </div>
          )}

          {actions}

          {/* Theme Toggle Button (Modo Escuro / Noturno — no < sm fica também no drawer móvel) */}
          <button
            type="button"
            onClick={toggleTheme}
            className="hidden sm:flex h-[44px] w-[44px] min-h-[44px] min-w-[44px] lg:h-9 lg:w-9 lg:min-h-[36px] lg:min-w-[36px] shrink-0 items-center justify-center rounded-full border border-line bg-card text-muted hover:border-primary hover:text-foreground transition-colors shadow-2xs"
            aria-label={isDark ? "Mudar para modo claro" : "Mudar para modo escuro"}
            title={isDark ? "Modo Claro" : "Modo Noturno"}
          >
            {isDark ? <Sun className="h-4 w-4 text-gold" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Notifications Button + Popover */}
          <div className="relative shrink-0" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((prev) => !prev);
                onNotificationClick?.();
              }}
              className={cn(
                "relative flex h-[44px] w-[44px] min-h-[44px] min-w-[44px] lg:h-9 lg:w-9 lg:min-h-[36px] lg:min-w-[36px] items-center justify-center rounded-full border border-line bg-card text-muted hover:border-muted hover:text-foreground transition-colors shadow-2xs",
                notifOpen && "border-primary text-foreground"
              )}
              aria-label="Notificações"
              aria-expanded={notifOpen}
              title="Central de Notificações"
            >
              <Bell className="h-4 w-4" />
              {effectiveCount > 0 && (
                <span className="absolute top-0.5 right-0.5 lg:-top-0.5 lg:-right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red px-1 text-[9px] font-extrabold text-white">
                  {effectiveCount > 99 ? "99+" : effectiveCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div
                role="region"
                aria-label="Central de Notificações"
                className="absolute right-0 mt-2 w-[min(22rem,calc(100vw-1rem))] sm:w-96 rounded-xl border border-line bg-popover text-popover-foreground shadow-floating z-50 overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-line px-4 py-3 bg-muted-bg/60">
                  <div>
                    <div className="font-heading text-xs font-bold text-ink">
                      Notificações do Sistema
                    </div>
                    <div className="text-[10px] text-muted">
                      {effectiveCount > 0
                        ? `${effectiveCount} pendência(s) não lida(s)`
                        : notificationsEmptyText}
                    </div>
                  </div>
                  {onMarkAllNotificationsRead && effectiveCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onMarkAllNotificationsRead()}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold text-tag-greenText bg-mint hover:bg-mint-dark transition-colors"
                    >
                      <CheckCheck className="h-3 w-3" />
                      Ler todas
                    </button>
                  )}
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-line">
                  {!notifications || notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-muted">
                      Nenhuma notificação recente encontrada.
                    </div>
                  ) : (
                    notifications.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNotificationItemClick?.(item);
                        }}
                        className={cn(
                          "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-paper/80",
                          item.unread !== false && "bg-mint/25"
                        )}
                      >
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted-bg border border-line">
                          {getCategoryIcon(item.category)}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-bold text-ink">
                              {item.title}
                            </span>
                            {item.unread !== false && (
                              <span className="h-2 w-2 shrink-0 rounded-full bg-red" />
                            )}
                          </div>
                          {item.description && (
                            <p className="line-clamp-2 text-[11px] text-muted leading-snug">
                              {item.description}
                            </p>
                          )}
                          {item.timeLabel && (
                            <span className="block text-[10px] font-medium text-muted/80">
                              {item.timeLabel}
                            </span>
                          )}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* User Profile Pill */}
          <div className="flex items-center gap-1 sm:gap-1.5 pl-1 border-l border-line ml-0.5 shrink-0">
            <button
              type="button"
              onClick={onProfileClick}
              className="flex min-h-[44px] min-w-[44px] lg:min-h-[38px] lg:min-w-0 items-center justify-center lg:justify-start gap-1.5 sm:gap-2 text-left p-1 rounded-md hover:bg-muted-bg transition-colors"
              title="Meu Perfil e Acessos"
            >
              <Avatar
                name={userName}
                initials={userInitials}
                src={userAvatarSrc}
                size="md"
                paletteIndex={0}
              />
              <div className="hidden xl:flex flex-col text-left min-w-0 max-w-[155px]">
                <span className="text-xs font-bold text-foreground leading-tight hover:underline truncate">
                  {userName}
                </span>
                {userRole && (
                  <span className="text-[10px] text-muted truncate">
                    {userRole}
                  </span>
                )}
              </div>
            </button>

            {/* Logout Action Button */}
            {onLogoutClick && (
              <button
                type="button"
                onClick={onLogoutClick}
                className="flex h-[44px] w-[44px] min-h-[44px] min-w-[44px] lg:h-9 lg:w-9 lg:min-h-[36px] lg:min-w-[36px] shrink-0 items-center justify-center rounded-full border border-line bg-card text-muted hover:border-red hover:text-red hover:bg-red/5 transition-colors shadow-2xs"
                title="Sair do Sistema (Logout)"
                aria-label="Sair do Sistema"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>
    );
  }
);
Topbar.displayName = "Topbar";
