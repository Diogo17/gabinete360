"use client";

import React, { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useOrganization } from "../lib/tenant/context";
import { Badge } from "@gabinete360/ui";
import { Building2, Check, ChevronDown } from "lucide-react";

export function OrganizationSwitcher({ fullWidth = false }: { fullWidth?: boolean }) {
  const router = useRouter();
  const { organization, availableOrganizations, switchOrganization, isLoading } = useOrganization();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (!organization) return null;

  return (
    <div
      className={`relative inline-block text-left min-w-0 ${fullWidth ? "w-full" : ""}`}
      ref={dropdownRef}
    >
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={isLoading}
        className={`flex min-h-[44px] lg:min-h-[34px] items-center justify-between gap-2 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-semibold text-ink shadow-sm hover:border-green/30 hover:bg-paper transition-all focus:outline-none focus:ring-2 focus:ring-green/20 ${
          fullWidth ? "w-full" : "max-w-[175px]"
        }`}
        aria-expanded={isOpen}
        aria-haspopup="true"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Building2 className="h-3.5 w-3.5 text-green shrink-0" />
          <span className="truncate">{organization.name}</span>
        </span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-muted transition-transform duration-200 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div
          className={`absolute z-50 mt-1.5 w-[min(18rem,calc(100vw-1.5rem))] sm:w-64 rounded-xl border border-line bg-card p-1.5 shadow-card animate-in fade-in zoom-in-95 duration-100 ${
            fullWidth ? "left-0" : "right-0"
          }`}
        >
          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">
            Alternar Gabinete / Câmara
          </div>
          <div className="mt-1 space-y-0.5 max-h-64 overflow-y-auto">
            {availableOrganizations.map((org) => {
              const isSelected = org.slug === organization.slug;
              return (
                <button
                  key={org.id}
                  onClick={async () => {
                    await switchOrganization(org.slug);
                    setIsOpen(false);
                    router.refresh();
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    isSelected
                      ? "bg-mint/40 font-bold text-green"
                      : "text-ink hover:bg-paper"
                  }`}
                >
                  <div className="flex flex-col gap-0.5 overflow-hidden">
                    <span className="truncate">{org.name}</span>
                    <span className="text-[10px] text-muted capitalize">
                      {org.kind === "individual" ? "Gabinete Individual" : "Câmara Municipal"}
                    </span>
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 text-green shrink-0 ml-2" />}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 border-t border-line pt-1 px-2.5 py-1 text-[10px] text-muted flex items-center justify-between">
            <span>Status</span>
            <Badge variant="green" dot>
              Ativo
            </Badge>
          </div>
        </div>
      )}
    </div>
  );
}
