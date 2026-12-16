"use client";

import * as React from "react";
import { Sun, Moon, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { Sidebar, type SidebarProps } from "./sidebar";

export interface MobileNavProps extends SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

export function MobileNav({ isOpen, onClose, ...sidebarProps }: MobileNavProps) {
  const [isDark, setIsDark] = React.useState(false);

  React.useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
  }, [isOpen]);

  const toggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    if (nextDark) {
      document.documentElement.classList.add("dark");
      document.documentElement.setAttribute("data-theme", "dark");
      localStorage.setItem("gabinete360_theme", "dark");
    } else {
      document.documentElement.classList.remove("dark");
      document.documentElement.setAttribute("data-theme", "light");
      localStorage.setItem("gabinete360_theme", "light");
    }
  };

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    if (isOpen) {
      document.body.style.overflow = "hidden";
      window.addEventListener("keydown", handleKeyDown);
    } else {
      document.body.style.overflow = "unset";
    }

    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 lg:hidden flex">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-ink/40 backdrop-blur-xs transition-opacity animate-in fade-in"
        onClick={onClose}
      />

      {/* Drawer */}
      <div className="relative z-10 flex h-full w-[min(20rem,88vw)] flex-col bg-card shadow-xl animate-in slide-in-from-left duration-200">
        <div className="absolute top-2.5 right-2.5 z-20">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-[44px] w-[44px] min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted hover:text-foreground hover:bg-muted-bg transition-colors"
            aria-label="Fechar navegação"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <Sidebar className="w-full flex-1 min-h-0 border-r-0" {...sidebarProps} />
        <div className="sm:hidden border-t border-line bg-paper/80 px-4 py-2.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex w-full min-h-[44px] items-center justify-between rounded-lg border border-line bg-card px-3 text-xs font-semibold text-ink hover:bg-muted-bg transition-colors"
          >
            <span>{isDark ? "Mudar para Modo Claro" : "Mudar para Modo Noturno"}</span>
            {isDark ? <Sun className="h-4 w-4 text-gold" /> : <Moon className="h-4 w-4 text-muted" />}
          </button>
        </div>
      </div>
    </div>
  );
}
