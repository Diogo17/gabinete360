"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ClientShell } from "../../../components/client-shell";
import { useOrganization } from "../../../lib/tenant/context";
import {
  upsertLegislativeItem,
  type DbLegislativeType,
} from "../../../lib/actions/cabinet-management";
import { JANUARIA_DOCUMENT_STRUCTURES } from "@/lib/legislative/presets/januaria-document-templates";
import { runRedFlagChecker } from "@/lib/legislative/red-flag-checker";
import { buildConfidencePanel } from "@/lib/legislative/confidence-panel";
import {
  Card,
  CardContent,
  Button,
  Input,
  Textarea,
  Badge,
} from "@gabinete360/ui";
import { Scale, Save } from "lucide-react";

const DOC_TYPE_TO_DB: Record<string, DbLegislativeType> = {
  projeto_de_lei: "bill_project",
  projeto_de_lei_complementar: "bill_project",
  projeto_de_resolucao: "resolution",
  requerimento: "requirement",
  pedido_informacao: "requirement",
  indicacao: "indication",
  oficio: "indication",
};

export default function JanuariaDocumentosPage() {
  const { organization, parliamentaryProfile, profile } = useOrganization();
  const [selectedType, setSelectedType] = useState(
    JANUARIA_DOCUMENT_STRUCTURES[0]!.documentType
  );
  const [docNumber, setDocNumber] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [content, setContent] = useState("");
  const [hasJustification, setHasJustification] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const current =
    JANUARIA_DOCUMENT_STRUCTURES.find((d) => d.documentType === selectedType) ??
    JANUARIA_DOCUMENT_STRUCTURES[0]!;

  const redFlags = runRedFlagChecker({
    documentType: current.documentType,
    content,
    hasLocalNormConfigured: true,
    hasJustification,
    profileJurisdiction: "municipal",
    recipientJurisdiction: "municipal",
  });

  const confidence = buildConfidencePanel({
    providedFieldsCount: content.trim().length > 20 ? current.requiredFields.length : 1,
    requiredFieldsCount: current.requiredFields.length,
    verifiedSourcesCount: 1,
    unverifiedReferencesCount: 0,
    redFlagsCount: redFlags.length,
  });

  async function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaveSuccess(null);

    if (!organization?.id) {
      setSaveError("Gabinete ativo não identificado.");
      return;
    }
    if (!docNumber.trim() || !docTitle.trim() || content.trim().length < 20) {
      setSaveError(
        "Informe numeração, ementa/título e redija o texto da minuta (mín. 20 caracteres)."
      );
      return;
    }

    setSaving(true);
    try {
      const authorship =
        parliamentaryProfile?.full_name ||
        parliamentaryProfile?.legislator_name ||
        profile?.display_name ||
        organization.name;

      const res = await upsertLegislativeItem(organization.id, {
        type: DOC_TYPE_TO_DB[current.documentType] ?? "indication",
        number: docNumber.trim(),
        title: docTitle.trim(),
        summary: content.trim(),
        status: "draft",
        authorship,
        is_public: false,
      });

      if (!res.success || !res.data) {
        setSaveError(res.error || "Não foi possível salvar a minuta legislativa.");
        return;
      }

      setSaveSuccess(
        `Minuta ${res.data.number} salva como rascunho em Produção Legislativa.`
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atuação Legislativa", href: "/legislativo" },
        { label: "Modelos Januária-MG", current: true },
      ]}
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center gap-2">
          <Scale className="h-4 w-4 shrink-0" />
          <span>
            <strong>Elaboração Regimental — Câmara Municipal de Januária-MG</strong> · LOM nº 1/1990 (até Emenda 22/2024) e Regimento Interno nº 1/1990 (até Resolução 2/2024).
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form onSubmit={handleSaveDraft} className="space-y-4 lg:col-span-2 text-xs">
            <Card>
              <CardContent className="p-4 space-y-4">
                <div>
                  <label className="block font-semibold mb-1">Espécie Documental</label>
                  <select
                    value={selectedType}
                    onChange={(e) => setSelectedType(e.target.value)}
                    className="w-full appearance-none rounded-md border border-line bg-card px-3 py-2 text-xs text-ink"
                  >
                    {JANUARIA_DOCUMENT_STRUCTURES.map((doc) => (
                      <option key={doc.documentType} value={doc.documentType}>
                        {doc.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-md border border-line bg-paper p-3 text-xs space-y-1">
                  <div>
                    <strong>Base Legal:</strong> {current.legalBasis}
                  </div>
                  <div>
                    <strong>Quórum:</strong> {current.quorum} · <strong>Turnos:</strong> {current.turns} ·{" "}
                    <strong>Prazo Comissão:</strong> {current.commissionDeadlineDays} dias
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Numeração *</label>
                    <Input
                      placeholder="Ex.: MIN-001/2026"
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">Ementa / Título *</label>
                    <Input
                      placeholder="Resumo oficial da matéria legislativa..."
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Minuta / Texto Estruturado *</label>
                  <Textarea
                    rows={10}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder={current.draftSections.join("\n")}
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={hasJustification}
                    onChange={(e) => setHasJustification(e.target.checked)}
                  />
                  <span>Justificativa fática e jurídica preenchida</span>
                </label>

                {saveError && (
                  <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700 text-xs">
                    {saveError}
                  </div>
                )}

                {saveSuccess && (
                  <div className="p-2.5 rounded border border-green/30 bg-mint/30 text-green text-xs flex items-center justify-between">
                    <span>{saveSuccess}</span>
                    <Link href="/legislativo" className="font-bold underline">
                      Abrir Legislativo →
                    </Link>
                  </div>
                )}

                <div className="flex justify-end pt-2 border-t border-line">
                  <Button type="submit" variant="primary" size="sm" disabled={saving}>
                    <Save className="h-3.5 w-3.5 mr-1" />
                    {saving ? "Salvando Rascunho..." : "Salvar Rascunho no Legislativo"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </form>

          <aside className="space-y-4">
            <Card>
              <CardContent className="p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Completude &amp; Evidências
                </h2>
                <p className="mt-1 text-2xl font-bold font-heading text-ink">
                  {confidence.completenessPercent}%
                </p>
                <p className="text-xs text-muted">{confidence.statusLabel}</p>
                <p className="mt-2 text-[11px] text-muted">{confidence.disclaimer}</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Alertas de Competência (Januária-MG)
                </h2>
                <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-ink">
                  {current.competencyAlerts.map((alert, i) => (
                    <li key={i}>{alert}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Red Flag Checker
                  </h2>
                  <Badge variant={redFlags.length === 0 ? "green" : "amber"}>
                    {redFlags.length}
                  </Badge>
                </div>
                {redFlags.length === 0 ? (
                  <p className="mt-2 text-xs text-green font-medium">
                    Nenhum alerta crítico detectado no texto.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2 text-xs">
                    {redFlags.map((flag) => (
                      <li key={flag.code} className="rounded bg-amber-50 p-2 text-amber-900 border border-amber-200">
                        <strong>{flag.title}:</strong> {flag.suggestion}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </ClientShell>
  );
}
