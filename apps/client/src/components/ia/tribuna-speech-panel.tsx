"use client";

import React, { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Textarea,
} from "@gabinete360/ui";
import {
  Copy,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from "lucide-react";

interface SpeechPayload {
  title: string;
  opening: string;
  bodySections: Array<{
    heading: string;
    spokenText: string;
    estimatedSeconds: number;
  }>;
  closing: string;
  keyNormCitations: string[];
  estimatedWords: number;
  durationMinutes: number;
}

export function TribunaSpeechPanel({ organizationId }: { organizationId?: string }) {
  const [topic, setTopic] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<3 | 5 | 8>(5);
  const [tone, setTone] = useState<
    "firme_fiscalizador" | "propositivo_tecnico" | "emocionante_comunitario"
  >("propositivo_tecnico");
  const [keyFacts, setKeyFacts] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speech, setSpeech] = useState<SpeechPayload | null>(null);
  const [copied, setCopied] = useState(false);

  // Cronômetro regimental RI Art. 40 (5 + 3 min prorrogação)
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 4) {
      setError("Informe o tema do discurso de tribuna.");
      return;
    }
    setLoading(true);
    setError(null);
    setTimerRunning(false);
    setElapsedSec(0);
    try {
      const res = await fetch("/api/ia/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(organizationId ? { organizationId } : {}),
          topic: topic.trim(),
          durationMinutes,
          tone,
          ...(keyFacts.trim() ? { keyFacts: keyFacts.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        speech?: SpeechPayload;
      };
      if (!res.ok || !data.success || !data.speech) {
        setError(data.error || "Não foi possível gerar o discurso de tribuna.");
        return;
      }
      setSpeech(data.speech);
    } catch {
      setError("Erro de conexão ao gerar discurso.");
    } finally {
      setLoading(false);
    }
  };

  const totalTargetSec = (speech?.durationMinutes ?? durationMinutes) * 60;
  const remainingSec = totalTargetSec - elapsedSec;
  const absRem = Math.abs(remainingSec);
  const fmtTime = `${remainingSec < 0 ? "-" : ""}${String(Math.floor(absRem / 60)).padStart(
    2,
    "0"
  )}:${String(absRem % 60).padStart(2, "0")}`;

  const fullText = speech
    ? [
        speech.title,
        "",
        speech.opening,
        "",
        ...speech.bodySections.map((b) => `[${b.heading}]\n${b.spokenText}`),
        "",
        speech.closing,
      ].join("\n")
    : "";

  const handleCopy = async () => {
    if (!fullText) return;
    await navigator.clipboard.writeText(fullText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <Card className="lg:col-span-5 border-line">
        <CardHeader className="py-3 px-4 border-b border-line">
          <CardTitle className="text-sm font-semibold flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-green" /> Preparação de Tribuna (RI Art. 40)
            </span>
            <Badge variant="blue">Res. 5/2022</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          <form onSubmit={handleGenerate} className="space-y-3.5 text-xs">
            <div>
              <label className="font-semibold block mb-1">
                Assunto do Pronunciamento no Grande Expediente *
              </label>
              <Textarea
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                rows={4}
                placeholder="Ex.: Defesa do atendimento médico-odontológico mensal na zona rural de Januária (LOM Art. 147) e cobrança de cronograma de estradas..."
                required
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Tempo Regimental (RI Art. 40)</label>
              <div className="grid grid-cols-3 gap-2">
                {([3, 5, 8] as const).map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setDurationMinutes(mins)}
                    className={`py-2 px-2 rounded border font-semibold cursor-pointer transition ${
                      durationMinutes === mins
                        ? "bg-green text-white border-green"
                        : "bg-paper text-ink border-line hover:border-green/50"
                    }`}
                  >
                    {mins} min
                    <span className="block text-[10px] font-normal opacity-80">
                      {mins === 3 ? "Breve / Líder" : mins === 5 ? "Padrão (Art. 40)" : "5 + 3 min Prorr."}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="font-semibold block mb-1">Tom Oratório</label>
              <select
                value={tone}
                onChange={(e) =>
                  setTone(
                    e.target.value as
                      | "firme_fiscalizador"
                      | "propositivo_tecnico"
                      | "emocionante_comunitario"
                  )
                }
                className="w-full h-9 rounded border border-line bg-white px-2.5 text-xs text-ink"
              >
                <option value="propositivo_tecnico">Propositivo e Técnico (soluções)</option>
                <option value="firme_fiscalizador">Firme e Fiscalizador (cobrança legal)</option>
                <option value="emocionante_comunitario">Próximo da Comunidade / Popular</option>
              </select>
            </div>

            <div>
              <label className="font-semibold block mb-1">
                Dados, Bairros ou Números Reais (opcional)
              </label>
              <Input
                value={keyFacts}
                onChange={(e) => setKeyFacts(e.target.value)}
                placeholder="Ex.: Protocolo #AT-1042, comunidade de São Joaquim, 18 dias sem coleta"
              />
            </div>

            {error && (
              <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">
                {error}
              </div>
            )}

            <Button type="submit" variant="primary" disabled={loading} className="w-full">
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> Montando Discurso...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-1.5" /> Gerar Discurso Cronometrado
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="lg:col-span-7 border-line">
        <CardHeader className="py-3 px-4 border-b border-line flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold text-green">
            Roteiro de Tribuna + Cronômetro Regimental
          </CardTitle>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`font-mono font-bold px-2.5 py-1 rounded border ${
                remainingSec < 0
                  ? "bg-red-50 border-red-300 text-red-700"
                  : remainingSec <= 60
                  ? "bg-amber-50 border-amber-300 text-amber-800"
                  : "bg-mint/40 border-green/30 text-green"
              }`}
            >
              {fmtTime}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTimerRunning((v) => !v)}
            >
              {timerRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setTimerRunning(false);
                setElapsedSec(0);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            {speech && (
              <Button type="button" variant="secondary" size="sm" onClick={handleCopy}>
                <Copy className="h-3.5 w-3.5 mr-1" />
                {copied ? "Copiado!" : "Copiar Fala"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-4 text-xs space-y-3">
          {!speech ? (
            <p className="text-muted py-10 text-center">
              Configure o assunto e o tempo à esquerda para gerar sua fala no Plenário. O
              cronômetro ao vivo ajuda a controlar o limite de 5 minutos (+3 de prorrogação) do RI
              Art. 40.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="green">~{speech.estimatedWords} palavras</Badge>
                {speech.keyNormCitations.map((c, idx) => (
                  <Badge key={idx} variant="neutral">
                    {c}
                  </Badge>
                ))}
              </div>
              <div className="text-sm font-bold text-ink">{speech.title}</div>
              <div className="p-3 rounded bg-paper border border-line italic text-ink">
                {speech.opening}
              </div>
              {speech.bodySections.map((sec, idx) => (
                <div key={idx} className="p-3 rounded border border-line space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-green">{sec.heading}</span>
                    <span className="text-[11px] font-mono text-muted">
                      ~{sec.estimatedSeconds}s
                    </span>
                  </div>
                  <p className="text-ink leading-relaxed whitespace-pre-wrap">{sec.spokenText}</p>
                </div>
              ))}
              <div className="p-3 rounded bg-mint/20 border border-green/20 font-medium text-ink">
                {speech.closing}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
