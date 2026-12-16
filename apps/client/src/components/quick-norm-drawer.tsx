"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { NormMarkupRenderer } from "./norm-markup-renderer";
import { Badge, Button, Modal } from "@gabinete360/ui";
import { useOrganization } from "@/lib/tenant/context";
import { BookOpen, Check, Copy, ExternalLink, Search, Sparkles } from "lucide-react";

interface QuickNormResult {
  id: string;
  norm_document_id: string;
  norm_code: string;
  norm_title: string;
  node_type: string;
  code_label: string;
  heading: string;
  path_breadcrumb: string;
  status: string;
  consolidated_markup: string;
  clean_text: string;
  last_change_date?: string | null;
  last_change_norm?: string | null;
  last_change_summary?: string | null;
}

interface DynamicNormPreset {
  label: string;
  query: string;
  normCode?: string;
}

export function QuickNormDrawer({
  externalOpenSignal,
}: {
  externalOpenSignal?: number;
}) {
  const router = useRouter();
  const { organization } = useOrganization();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [normCode, setNormCode] = useState<"ALL" | "LOM" | "RI">("ALL");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [viewMode, setViewMode] = useState<"consolidated" | "clean">("consolidated");
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<QuickNormResult[]>([]);
  const [presets, setPresets] = useState<DynamicNormPreset[]>([]);
  const [chamberLabel, setChamberLabel] = useState("Câmara Municipal");
  const [docsCount, setDocsCount] = useState(0);
  const [selected, setSelected] = useState<QuickNormResult | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (externalOpenSignal && externalOpenSignal > 0) {
      setOpen(true);
    }
  }, [externalOpenSignal]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onCustomEvent = () => setOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("gabinete360:open-norm-lookup", onCustomEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("gabinete360:open-norm-lookup", onCustomEvent);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  const runSearch = useCallback(
    async (qStr: string, code: string, changedOnly: boolean) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          q: qStr,
          normCode: code,
          onlyChanged: String(changedOnly),
        });
        if (organization?.id) {
          params.set("orgId", organization.id);
        }
        const res = await fetch(`/api/normas/search?${params.toString()}`);
        const json = await res.json().catch(() => null);
        if (res.ok && json) {
          const rows = (json.items ?? []) as QuickNormResult[];
          setItems(rows);
          setPresets((json.presets ?? []) as DynamicNormPreset[]);
          if (json.chamberName) setChamberLabel(String(json.chamberName));
          if (Array.isArray(json.documents)) setDocsCount(json.documents.length);
          setSelected((prev) => (prev && rows.some((r) => r.id === prev.id) ? prev : rows[0] ?? null));
        }
      } finally {
        setLoading(false);
      }
    },
    [organization?.id]
  );

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      void runSearch(query, normCode, onlyChanged);
    }, 150);
    return () => clearTimeout(timer);
  }, [open, query, normCode, onlyChanged, runSearch]);

  const handleCopyCitation = async (item: QuickNormResult) => {
    const snippet = `[${item.norm_code} — ${item.code_label}]: ${item.clean_text}`;
    await navigator.clipboard?.writeText(snippet);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <Modal
      isOpen={open}
      onClose={() => setOpen(false)}
      title="Consulta Rápida Ao Vivo — Lei Orgânica & Regimento Interno"
      description="Atalho global (Ctrl+K) para pesquisar artigos, capítulos, prazos, quóruns e redações riscadas durante o Plenário ou redação."
      size="lg"
    >
      <div className="space-y-3 text-xs">
        {/* Busca e filtros */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-green absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Digite artigo (ex.: 52, 125-A, 228), capítulo ou palavra-chave (veto, quórum, tribuna)..."
              className="h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-xs text-ink placeholder:text-muted/70 focus:border-green focus:outline-none focus:ring-1 focus:ring-green"
            />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {(["ALL", "LOM", "RI"] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setNormCode(code)}
                className={`px-2.5 py-1.5 rounded-md border font-semibold cursor-pointer ${
                  normCode === code
                    ? "bg-green text-white border-green"
                    : "bg-paper text-ink border-line hover:bg-card"
                }`}
              >
                {code === "ALL" ? "Todas" : code}
              </button>
            ))}
          </div>
        </div>

        {/* Atalhos dinâmicos da Câmara ativa */}
        {presets.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setNormCode((p.normCode as "ALL" | "LOM" | "RI") || "ALL");
                  setQuery(p.query);
                }}
                className="px-2 py-1 rounded-full border border-line bg-paper/60 hover:bg-mint/40 text-[11px] font-medium text-ink cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={onlyChanged}
              onChange={(e) => setOnlyChanged(e.target.checked)}
              className="accent-[#176B52]"
            />
            <span>Mostrar apenas dispositivos alterados / revogados</span>
          </label>
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode("consolidated")}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                viewMode === "consolidated"
                  ? "border-green bg-mint/40 text-tag-greenText font-semibold"
                  : "border-line text-muted"
              }`}
            >
              Com Riscados
            </button>
            <button
              type="button"
              onClick={() => setViewMode("clean")}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                viewMode === "clean"
                  ? "border-green bg-mint/40 text-tag-greenText font-semibold"
                  : "border-line text-muted"
              }`}
            >
              Texto Limpo
            </button>
          </div>
        </div>

        {/* Lista + Detalhe lado a lado */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 md:max-h-[430px] min-w-0">
          <div className="md:col-span-5 min-w-0 border border-line rounded-lg overflow-y-auto max-h-[220px] md:max-h-[420px] divide-y divide-line bg-paper/30">
            {loading ? (
              <div className="p-4 text-center text-muted">Consultando LOM & RI...</div>
            ) : items.length === 0 ? (
              <div className="p-4 text-center text-muted">Nenhum dispositivo encontrado.</div>
            ) : (
              items.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setSelected(it)}
                  className={`w-full text-left p-2.5 transition-colors cursor-pointer ${
                    selected?.id === it.id ? "bg-mint/35" : "hover:bg-card"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-ink">
                      [{it.norm_code}] {it.code_label}
                    </span>
                    {it.status !== "vigente" && (
                      <Badge variant={it.status === "revogado" ? "red" : it.status === "incluido" ? "green" : "blue"}>
                        {it.status}
                      </Badge>
                    )}
                  </div>
                  <div className="text-[10px] text-muted truncate">{it.path_breadcrumb}</div>
                  <div className="text-[11px] text-ink/80 line-clamp-2 mt-0.5">{it.clean_text}</div>
                </button>
              ))
            )}
          </div>

          <div className="md:col-span-7 min-w-0 border border-line rounded-lg p-3 overflow-y-auto max-h-[260px] md:max-h-[420px] bg-card space-y-3">
            {selected ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-line">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="green">{selected.norm_code}</Badge>
                      <span className="font-heading font-bold text-sm text-ink">
                        {selected.code_label}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted mt-0.5">{selected.path_breadcrumb}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => handleCopyCitation(selected)}
                    >
                      {copiedId === selected.id ? (
                        <>
                          <Check className="h-3 w-3 mr-1 text-green" /> Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3 mr-1" /> Citar
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => {
                        setOpen(false);
                        router.push(`/normas?doc=${selected.norm_document_id}&node=${selected.id}`);
                      }}
                    >
                      <ExternalLink className="h-3 w-3 mr-1" /> Abrir / Editar
                    </Button>
                  </div>
                </div>

                {selected.last_change_norm && (
                  <div className="rounded border border-blue/25 bg-blue/5 p-2 text-[11px] text-ink">
                    <strong className="text-blue">Última alteração ({selected.last_change_date || "—"}):</strong>{" "}
                    {selected.last_change_norm}
                    {selected.last_change_summary ? ` — ${selected.last_change_summary}` : ""}
                  </div>
                )}

                <NormMarkupRenderer
                  markup={selected.consolidated_markup}
                  cleanText={selected.clean_text}
                  mode={viewMode}
                />
              </>
            ) : (
              <div className="p-6 text-center text-muted space-y-2">
                <BookOpen className="h-6 w-6 mx-auto opacity-50" />
                <div>
                  {docsCount === 0
                    ? `Nenhuma Lei Orgânica ou Regimento Interno importado ainda para ${chamberLabel}.`
                    : "Selecione um artigo ao lado para visualizar o texto consolidado."}
                </div>
                <div className="text-[11px] inline-flex items-center gap-1 text-green">
                  <Sparkles className="h-3 w-3" />{" "}
                  {docsCount === 0
                    ? "Acesse Normas Vivas → Importar PDF / Texto Base para indexar a legislação local"
                    : `${chamberLabel} — ${docsCount} norma(s) oficial(is) consolidada(s)`}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
