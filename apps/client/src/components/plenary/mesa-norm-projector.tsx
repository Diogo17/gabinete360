"use client";

import React, { useEffect, useState } from "react";
import { NormMarkupRenderer } from "../norm-markup-renderer";
import type { NormNode } from "@gabinete360/types";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@gabinete360/ui";
import { BookOpen, Monitor, Search, X } from "lucide-react";

interface SearchHit {
  id: string;
  norm_code: "LOM" | "RI";
  code_label: string;
  heading?: string | null;
  path_breadcrumb: string;
  status: string;
  consolidated_markup: string;
  clean_text: string;
}

interface MesaNormProjectorProps {
  projectedNode: NormNode | null;
  onProjectNode: (nodeId: string | null) => Promise<void>;
}

export function MesaNormProjector({ projectedNode, onProjectNode }: MesaNormProjectorProps) {
  const [q, setQ] = useState("152");
  const [normCode, setNormCode] = useState<"ALL" | "LOM" | "RI">("ALL");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/normas/search?q=${encodeURIComponent(q)}&normCode=${encodeURIComponent(normCode)}`
        );
        const json = await res.json().catch(() => null);
        if (!cancelled && res.ok && json?.items) {
          setResults(json.items);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, normCode]);

  return (
    <div className="space-y-4">
      {projectedNode && (
        <Card className="border-[#176B52]/50 bg-[#176B52]/5">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm flex items-center gap-2 text-[#34D399]">
                <Monitor className="h-4 w-4" />
                Projetado Agora nos Telões: {projectedNode.code_label}
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => void onProjectNode(null)}>
                <X className="h-3.5 w-3.5 mr-1" /> Limpar Projeção
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-[11px] text-muted mb-2">{projectedNode.path_breadcrumb}</div>
            <NormMarkupRenderer
              markup={projectedNode.consolidated_markup}
              cleanText={projectedNode.clean_text}
              mode="consolidated"
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#176B52]" />
            Projetar Dispositivo da LOM ou Regimento Interno nos Telões (Questão de Ordem / RI Art. 152)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-4 w-4 text-muted absolute left-3 top-3" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Digite artigo (ex.: 152, 86, 125-A) ou palavra-chave..."
                className="pl-9"
              />
            </div>
            {(["ALL", "RI", "LOM"] as const).map((code) => (
              <Button
                key={code}
                size="sm"
                variant={normCode === code ? "primary" : "ghost"}
                onClick={() => setNormCode(code)}
              >
                {code === "ALL" ? "LOM + RI" : code}
              </Button>
            ))}
          </div>

          {loading ? (
            <div className="text-xs text-muted py-4">Consultando árvore jurídica...</div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {results.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-line bg-surface-muted/30 p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="blue">{item.norm_code}</Badge>
                      <span className="text-xs font-bold text-ink">{item.code_label}</span>
                      {item.heading && <span className="text-xs text-muted">— {item.heading}</span>}
                    </div>
                    <p className="text-[11px] text-muted">{item.path_breadcrumb}</p>
                    <p className="text-xs text-ink/90 line-clamp-3">{item.clean_text}</p>
                  </div>
                  <Button
                    variant={projectedNode?.id === item.id ? "primary" : "secondary"}
                    size="sm"
                    className="shrink-0"
                    onClick={() => void onProjectNode(item.id)}
                  >
                    <Monitor className="h-3.5 w-3.5 mr-1.5" />
                    {projectedNode?.id === item.id ? "Projetado" : "Projetar nos Telões"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
