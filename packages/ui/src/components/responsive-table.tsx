import * as React from "react";
import { cn } from "../lib/utils";
import { Table, Thead, Tbody, Tr, Th, Td } from "./table";

export interface ResponsiveColumn<T> {
  key: string;
  header: React.ReactNode;
  cell: (item: T) => React.ReactNode;
  mobileLabel?: string;
  mobileRole?: "title" | "subtitle" | "badge" | "meta" | "actions";
  hideOnMobile?: boolean;
  className?: string;
  headerClassName?: string;
}

export interface ResponsiveTableProps<T> {
  data: T[];
  columns: ResponsiveColumn<T>[];
  keyExtractor: (item: T, index: number) => string;
  emptyMessage?: React.ReactNode;
  emptyState?: React.ReactNode;
  onRowClick?: (item: T) => void;
  rowClassName?: (item: T) => string;
  cardClassName?: (item: T) => string;
  className?: string;
}

export function ResponsiveTable<T>({
  data,
  columns,
  keyExtractor,
  emptyMessage = "Nenhum registro encontrado.",
  emptyState,
  onRowClick,
  rowClassName,
  cardClassName,
  className,
}: ResponsiveTableProps<T>) {
  if (data.length === 0) {
    if (emptyState) return <>{emptyState}</>;
    return (
      <div className="py-10 px-4 text-center text-xs text-muted border border-dashed border-line rounded-xl bg-paper/40">
        {emptyMessage}
      </div>
    );
  }

  const titleCols = columns.filter((c) => !c.hideOnMobile && c.mobileRole === "title");
  const subtitleCols = columns.filter((c) => !c.hideOnMobile && c.mobileRole === "subtitle");
  const badgeCols = columns.filter((c) => !c.hideOnMobile && c.mobileRole === "badge");
  const actionCols = columns.filter((c) => !c.hideOnMobile && c.mobileRole === "actions");
  const metaCols = columns.filter(
    (c) =>
      !c.hideOnMobile &&
      c.mobileRole !== "title" &&
      c.mobileRole !== "subtitle" &&
      c.mobileRole !== "badge" &&
      c.mobileRole !== "actions"
  );

  // Caso nenhuma coluna tenha sido marcada explicitamente como title, usa a primeira visível
  const effectiveTitles = titleCols.length > 0 ? titleCols : metaCols.slice(0, 1);
  const effectiveMetas =
    titleCols.length > 0 ? metaCols : metaCols.slice(effectiveTitles.length);

  return (
    <div className={cn("w-full min-w-0", className)}>
      {/* Visão tabular para Tablet/Desktop (>= md) */}
      <div className="hidden md:block">
        <Table>
          <Thead>
            <Tr>
              {columns.map((col) => (
                <Th key={col.key} className={col.headerClassName}>
                  {col.header}
                </Th>
              ))}
            </Tr>
          </Thead>
          <Tbody>
            {data.map((item, idx) => (
              <Tr
                key={keyExtractor(item, idx)}
                onClick={onRowClick ? () => onRowClick(item) : undefined}
                className={cn(
                  onRowClick && "cursor-pointer",
                  rowClassName?.(item)
                )}
              >
                {columns.map((col) => (
                  <Td key={col.key} className={col.className}>
                    {col.cell(item)}
                  </Td>
                ))}
              </Tr>
            ))}
          </Tbody>
        </Table>
      </div>

      {/* Visão em cards estruturados para Celular (< md) */}
      <div className="md:hidden space-y-3">
        {data.map((item, idx) => (
          <div
            key={keyExtractor(item, idx)}
            onClick={onRowClick ? () => onRowClick(item) : undefined}
            className={cn(
              "min-w-0 rounded-xl border border-line bg-card p-3.5 shadow-2xs space-y-2.5",
              onRowClick && "cursor-pointer active:bg-paper/80",
              cardClassName?.(item)
            )}
          >
            {(effectiveTitles.length > 0 || badgeCols.length > 0) && (
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0 flex-1 space-y-0.5">
                  {effectiveTitles.map((col) => (
                    <div key={col.key} className="text-sm font-semibold text-ink break-words">
                      {col.cell(item)}
                    </div>
                  ))}
                  {subtitleCols.map((col) => (
                    <div key={col.key} className="text-xs text-muted break-words">
                      {col.cell(item)}
                    </div>
                  ))}
                </div>
                {badgeCols.length > 0 && (
                  <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                    {badgeCols.map((col) => (
                      <div key={col.key}>{col.cell(item)}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {effectiveMetas.length > 0 && (
              <div className="grid grid-cols-1 gap-1.5 pt-2 border-t border-line/70 text-xs">
                {effectiveMetas.map((col) => (
                  <div key={col.key} className="flex items-start justify-between gap-3 min-w-0">
                    <span className="text-[11px] font-medium text-muted shrink-0">
                      {col.mobileLabel ?? (typeof col.header === "string" ? col.header : col.key)}
                    </span>
                    <div className="text-right text-xs text-ink min-w-0 break-words">
                      {col.cell(item)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {actionCols.length > 0 && (
              <div
                className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line/70"
                onClick={(e) => e.stopPropagation()}
              >
                {actionCols.map((col) => (
                  <div key={col.key} className="flex flex-wrap items-center gap-1.5">
                    {col.cell(item)}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
