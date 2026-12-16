"use client";

import React from "react";

interface NormMarkupRendererProps {
  markup: string;
  cleanText?: string;
  mode?: "consolidated" | "clean";
  className?: string;
}

const ATTRIBUTION_REGEX =
  /((?:Alteração feita|Inclusão feita|Revogado|Redação dada|Incluído|Revogada|Suprimido|Eficácia suspensa)[^.\n]*(?:\.[^.\n]*)?)/gi;

function renderStyledPlainSegment(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(ATTRIBUTION_REGEX);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^(Alteração feita|Inclusão feita|Revogado|Redação dada|Incluído|Revogada|Suprimido|Eficácia suspensa)/i.test(part.trim())) {
      const lower = part.toLowerCase();
      const tone = lower.includes("revog") || lower.includes("suprim")
        ? "text-red bg-red/10 border-red/25"
        : lower.includes("inclus") || lower.includes("incluíd")
          ? "text-tag-greenText bg-mint/50 border-green/30"
          : lower.includes("suspens")
            ? "text-tag-amberText bg-tag-amberBg border-gold/40"
            : "text-blue bg-blue/10 border-blue/25";
      return (
        <span
          key={`${keyPrefix}-attr-${idx}`}
          className={`inline-block text-[11px] font-medium px-1.5 py-0.5 rounded border mx-1 ${tone}`}
        >
          {part.trim()}
        </span>
      );
    }
    return <React.Fragment key={`${keyPrefix}-txt-${idx}`}>{part}</React.Fragment>;
  });
}

/**
 * Renderiza texto jurídico consolidado no padrão Planalto/SAPL com <del>...</del>
 * de forma 100% segura em React (sem dangerouslySetInnerHTML).
 */
export function NormMarkupRenderer({
  markup,
  cleanText,
  mode = "consolidated",
  className = "",
}: NormMarkupRendererProps) {
  if (mode === "clean") {
    const clean =
      cleanText?.trim() ||
      markup
        .split(/\r?\n/)
        .filter((l) => !/^\s*<del>.*<\/del>\s*$/i.test(l.trim()))
        .map((l) => l.replace(/<del>[\s\S]*?<\/del>/g, "").trim())
        .filter(Boolean)
        .join("\n");

    return (
      <div className={`space-y-1.5 text-xs leading-relaxed text-ink whitespace-pre-line ${className}`}>
        {clean.split(/\r?\n/).map((line, i) => (
          <p key={i}>{renderStyledPlainSegment(line, `clean-${i}`)}</p>
        ))}
      </div>
    );
  }

  const lines = markup.split(/\r?\n/);

  return (
    <div className={`space-y-1.5 text-xs leading-relaxed text-ink ${className}`}>
      {lines.map((line, lineIdx) => {
        if (!line.trim()) return null;
        const segments = line.split(/(<del>[\s\S]*?<\/del>)/gi);
        return (
          <p key={lineIdx} className="leading-relaxed">
            {segments.map((seg, segIdx) => {
              if (!seg) return null;
              if (/^<del>/i.test(seg) && /<\/del>$/i.test(seg)) {
                const inner = seg.replace(/^<del>/i, "").replace(/<\/del>$/i, "");
                return (
                  <del
                    key={`${lineIdx}-${segIdx}`}
                    className="line-through decoration-red/70 text-muted bg-red/5 px-1 py-0.5 rounded-sm"
                  >
                    {inner}
                  </del>
                );
              }
              return (
                <React.Fragment key={`${lineIdx}-${segIdx}`}>
                  {renderStyledPlainSegment(seg, `${lineIdx}-${segIdx}`)}
                </React.Fragment>
              );
            })}
          </p>
        );
      })}
    </div>
  );
}
