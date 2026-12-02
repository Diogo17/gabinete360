import * as React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";
import { Avatar } from "../avatar";

export interface NavItem {
  label: string;
  href?: string;
  icon?: React.ReactNode;
  active?: boolean;
  badge?: string | number;
  badgeVariant?: "green" | "amber" | "blue" | "red" | "neutral";
  onClick?: () => void;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
  defaultOpen?: boolean;
}

export interface SidebarProps extends React.HTMLAttributes<HTMLElement> {
  brandTitle?: string;
  brandSubtitle?: string;
  logoText?: string;
  logoNode?: React.ReactNode;
  orgName?: string;
  orgSubtitle?: string;
  orgInitials?: string;
  groups: NavGroup[];
  footer?: React.ReactNode;
}

export const Sidebar = React.forwardRef<HTMLElement, SidebarProps>(
  (
    {
      className,
      brandTitle = "Gabinete 360°",
      brandSubtitle = "DM IA STUDIO",
      logoText = "360°",
      logoNode,
      orgName,
      orgSubtitle,
      orgInitials = "GD",
      groups,
      footer,
      ...props
    },
    ref
  ) => {
    const navContainerRef = React.useRef<HTMLDivElement | null>(null);

    // Estado dos blocos em cascata/acordeão
    const [openGroups, setOpenGroups] = React.useState<Record<string, boolean>>(() => {
      const initial: Record<string, boolean> = {};
      groups.forEach((g) => {
        // Se o grupo contém algum item ativo, ele inicia aberto por padrão
        const hasActive = g.items.some((i) => i.active);
        initial[g.label] = g.defaultOpen !== undefined ? g.defaultOpen : hasActive || true;
      });
      return initial;
    });

    // Se a rota mudar e um grupo tiver item ativo, garante que ele se abra
    React.useEffect(() => {
      groups.forEach((g) => {
        if (g.items.some((i) => i.active)) {
          setOpenGroups((prev) => ({ ...prev, [g.label]: true }));
        }
      });
    }, [groups]);

    // Preservar a posição do scroll da barra lateral após cliques de navegação
    React.useEffect(() => {
      const savedScroll = sessionStorage.getItem("gabinete360_sidebar_scroll");
      if (savedScroll && navContainerRef.current) {
        navContainerRef.current.scrollTop = Number(savedScroll);
      }
    }, [groups]);

    const handleItemClick = (onClick?: () => void) => {
      if (navContainerRef.current) {
        sessionStorage.setItem(
          "gabinete360_sidebar_scroll",
          String(navContainerRef.current.scrollTop)
        );
      }
      onClick?.();
    };

    const toggleGroup = (label: string) => {
      setOpenGroups((prev) => ({
        ...prev,
        [label]: !prev[label],
      }));
    };

    return (
      <aside
        ref={ref}
        className={cn(
          "flex h-screen w-64 shrink-0 flex-col border-r border-line bg-card select-none transition-all duration-200",
          className
        )}
        {...props}
      >
        {/* Brand Header com Logomarca Oficial Integrada */}
        <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          {logoNode || (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-squircle bg-green text-white font-heading text-sm font-extrabold shadow-sm">
              {logoText}
            </div>
          )}
          {!logoNode && (
            <div className="flex flex-col min-w-0">
              <span className="truncate font-heading text-sm font-extrabold tracking-tight text-ink">
                {brandTitle}
              </span>
              <span className="truncate text-[10px] font-bold uppercase tracking-wider text-muted">
                {brandSubtitle}
              </span>
            </div>
          )}
        </div>

        {/* Org Banner (Gabinete Selecionado) */}
        {orgName && (
          <div className="flex items-center gap-2.5 border-b border-line bg-paper/60 px-4 py-2.5">
            <Avatar initials={orgInitials} name={orgName} size="sm" paletteIndex={1} />
            <div className="flex flex-col min-w-0">
              <span className="truncate text-xs font-bold text-ink leading-tight">
                {orgName}
              </span>
              {orgSubtitle && (
                <span className="truncate text-[10px] text-muted">
                  {orgSubtitle}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Navigation Groups em Cascata (Acordeão) */}
        <div
          ref={navContainerRef}
          onScroll={() => {
            if (navContainerRef.current) {
              sessionStorage.setItem(
                "gabinete360_sidebar_scroll",
                String(navContainerRef.current.scrollTop)
              );
            }
          }}
          className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5"
        >
          {groups.map((group, groupIdx) => {
            const isOpen = openGroups[group.label] ?? true;
            const hasActiveItem = group.items.some((i) => i.active);

            return (
              <div key={groupIdx} className="rounded-lg border border-transparent bg-transparent">
                {/* Botão de Toggle da Cascata */}
                <button
                  type="button"
                  onClick={() => toggleGroup(group.label)}
                  className="flex w-full items-center justify-between px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted hover:text-ink hover:bg-paper/80 rounded transition-colors"
                >
                  <span className={cn(hasActiveItem && "text-tag-greenText font-extrabold")}>
                    {group.label}
                  </span>
                  <span className="text-muted/80">
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>

                {/* Subitens da Cascata */}
                {isOpen && (
                  <div className="space-y-0.5 pt-1 pl-1">
                    {group.items.map((item, itemIdx) => (
                      <button
                        key={itemIdx}
                        type="button"
                        onClick={() => handleItemClick(item.onClick)}
                        className={cn(
                          "flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium transition-colors text-left",
                          item.active
                            ? "bg-mint text-tag-greenText font-bold shadow-xs border-l-2 border-green"
                            : "text-muted hover:bg-mint/50 hover:text-ink"
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {item.icon && (
                            <span className="shrink-0 text-current">{item.icon}</span>
                          )}
                          <span className="truncate">{item.label}</span>
                        </div>
                        {item.badge !== undefined && (
                          <span
                            className={cn(
                              "rounded-pill px-1.5 py-0.2 text-[9px] font-bold",
                              item.active
                                ? "bg-green text-white"
                                : "bg-paper text-muted border border-line"
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Sidebar Footer */}
        {footer && (
          <div className="border-t border-line p-3">
            {footer}
          </div>
        )}
      </aside>
    );
  }
);
Sidebar.displayName = "Sidebar";
