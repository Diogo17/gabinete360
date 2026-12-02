import * as React from "react";
import { cn } from "../lib/utils";

export interface FilterChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  count?: number;
  label: string;
}

export const FilterChip = React.forwardRef<HTMLButtonElement, FilterChipProps>(
  ({ className, active, count, label, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type="button"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-xs font-semibold transition-all select-none border min-h-[32px]",
          active
            ? "border-green/35 bg-mint text-tag-greenText shadow-xs font-bold"
            : "border-line bg-surface text-muted hover:border-line-dark hover:text-ink hover:bg-paper",
          className
        )}
        {...props}
      >
        <span>{label}</span>
        {count !== undefined && (
          <span
            className={cn(
              "rounded-pill px-1.5 py-0.5 text-[10px] font-bold leading-none",
              active ? "bg-green text-white" : "bg-paper text-muted border border-line"
            )}
          >
            {count}
          </span>
        )}
      </button>
    );
  }
);
FilterChip.displayName = "FilterChip";
