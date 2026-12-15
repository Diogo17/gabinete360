"use client";

import React, { useState, useEffect, useCallback } from "react";
import type { PlatformAuditEvent } from "@gabinete360/types";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  Button,
  Select,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Modal,
  NoticeBanner,
  SkeletonLoader,
  ErrorState,
} from "@gabinete360/ui";
import { Search, Code2, Download, ChevronLeft, ChevronRight } from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { listAuditEventsAction } from "../../lib/actions/control-plane";
import { listUnifiedLogsAction } from "../../lib/actions/master-operations";

function csvCell(val: unknown): string {
  const str = String(val ?? "").replace(/"/g, '""');
  return `"${str}"`;
}

const PAGE_SIZE = 20;

export default function AdministrativeAuditPage() {
  const [activeTab, setActiveTab] = useState<"master" | "demands" | "signatures" | "vault" | "whatsapp">("master");
  const [logs, setLogs] = useState<PlatformAuditEvent[]>([]);
  const [opLogs, setOpLogs] = useState<{
    demandEvents: any[];
    signatureEvents: any[];
    reportGrants: any[];
    whatsappQueue: any[];
  }>({
    demandEvents: [],
    signatureEvents: [],
    reportGrants: [],
    whatsappQueue: [],
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [resultFilter, setResultFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState<PlatformAuditEvent | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, opRes] = await Promise.all([listAuditEventsAction(), listUnifiedLogsAction()]);
      if (!res.success) {
        setLoadError(res.error);
        return;
      }
      setLogs(res.data as PlatformAuditEvent[]);
      if (opRes.success) {
        setOpLogs(opRes.data);
      }
    } catch {
      setLoadError("Erro ao carregar trilha de auditoria e logs do sistema.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filteredLogs = logs.filter((log) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q ||
      Boolean(log.actor_name && log.actor_name.toLowerCase().includes(q)) ||
      log.action.toLowerCase().includes(q) ||
      log.resource_type.toLowerCase().includes(q) ||
      Boolean(log.tenant_name && log.tenant_name.toLowerCase().includes(q));

    const matchesResult = resultFilter === "all" || log.result === resultFilter;
    const matchesCategory = categoryFilter === "all" || log.action.startsWith(`${categoryFilter}.`);
    return matchesSearch && matchesResult && matchesCategory;
  });

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedLogs = filteredLogs.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleExportCsv = () => {
    const header = ["occurred_at", "actor_name", "action", "resource_type", "tenant_name", "result", "request_id"];
    const rows = filteredLogs.map((l) =>
      [
        l.occurred_at,
        l.actor_name || l.actor_admin_id || "",
        l.action,
        l.resource_type,
        l.tenant_name || "Plataforma Global",
        l.result,
        l.request_id || "",
      ]
        .map(csvCell)
        .join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `auditoria-control-plane-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const getResultBadge = (result: PlatformAuditEvent["result"]) => {
    switch (result) {
      case "success":
        return <Badge variant="green" dot>Sucesso</Badge>;
      case "denied":
        return <Badge variant="red" dot>Negado</Badge>;
      case "failure":
        return <Badge variant="amber" dot>Falha</Badge>;
      default:
        return <Badge variant="neutral">{result}</Badge>;
    }
  };

  return (
    <MasterShell
      title="Auditoria & Logs Consolidados da Plataforma"
      subtitle="Cofre imutável do Control Plane + eventos de demandas, assinaturas 360°, cofre e fila WhatsApp"
      badgeText="Append-Only Audit Vault"
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={filteredLogs.length === 0}
          onClick={handleExportCsv}
          className="text-xs whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 mr-1" /> Exportar CSV
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Visibilidade Integral de Segurança e Operação:</strong> Consulte toda ação administrativa (login, MFA, RBAC, CRUD) e eventos críticos dos gabinetes clientes.
      </NoticeBanner>

      {/* Tabs */}
      <div className="flex flex-wrap border-b border-line gap-2">
        <button
          type="button"
          onClick={() => setActiveTab("master")}
          className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "master" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Auditoria Master ({logs.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("demands")}
          className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "demands" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Demandas ({opLogs.demandEvents.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("signatures")}
          className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "signatures" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Assinaturas 360° ({opLogs.signatureEvents.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("vault")}
          className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "vault" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Cofre Denúncias ({opLogs.reportGrants.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("whatsapp")}
          className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "whatsapp" ? "border-green text-green" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          Fila WhatsApp ({opLogs.whatsappQueue.length})
        </button>
      </div>

      {loading ? (
        <Card>
          <CardContent className="p-4">
            <SkeletonLoader variant="table-row" count={5} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <ErrorState title="Erro ao carregar logs" message={loadError} retryLabel="Tentar novamente" onRetry={loadLogs} />
      ) : (
        <>
          {activeTab === "master" && (
            <div className="space-y-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
                    <div className="relative flex-1 w-full">
                      <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
                      <input
                        type="text"
                        placeholder="Filtrar por ação, administrador, recurso ou inquilino..."
                        value={searchTerm}
                        onChange={(e) => {
                          setSearchTerm(e.target.value);
                          setPage(1);
                        }}
                        className="h-10 w-full pl-9 pr-4 rounded-md border border-line bg-surface text-xs text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-green"
                      />
                    </div>
                    <div className="flex items-center gap-2 w-full md:w-auto">
                      <Select
                        aria-label="Filtrar por domínio da ação"
                        value={categoryFilter}
                        onChange={(e) => {
                          setCategoryFilter(e.target.value);
                          setPage(1);
                        }}
                        className="min-w-[165px]"
                        options={[
                          { value: "all", label: "Todos Domínios" },
                          { value: "admin", label: "Admins & Auth" },
                          { value: "tenant", label: "Clientes / Tenants" },
                          { value: "organization", label: "Organizações" },
                          { value: "support", label: "Suporte JIT" },
                          { value: "incident", label: "Incidentes" },
                          { value: "provisioning", label: "Provisionamento" },
                        ]}
                      />
                      <Select
                        aria-label="Filtrar por resultado"
                        value={resultFilter}
                        onChange={(e) => {
                          setResultFilter(e.target.value);
                          setPage(1);
                        }}
                        className="min-w-[175px]"
                        options={[
                          { value: "all", label: "Todos os Status" },
                          { value: "success", label: "Sucesso" },
                          { value: "denied", label: "Negado (Bloqueado)" },
                          { value: "failure", label: "Falha Técnica" },
                        ]}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex-row items-center justify-between pb-3">
                  <div>
                    <CardTitle>Eventos de Auditoria Administrativa</CardTitle>
                    <p className="text-xs text-muted mt-0.5">
                      Exibindo {pagedLogs.length} de {filteredLogs.length} eventos filtrados
                    </p>
                  </div>
                  <Badge variant="green" dot>Vault Sincronizado</Badge>
                </CardHeader>
                <CardContent className="p-0 overflow-x-auto">
                  <Table>
                    <Thead>
                      <Tr>
                        <Th className="px-3">Data / Hora</Th>
                        <Th className="px-3">Operador</Th>
                        <Th className="px-3">Ação</Th>
                        <Th className="px-3 hidden xl:table-cell">Recurso</Th>
                        <Th className="px-3">Inquilino</Th>
                        <Th className="px-3">Status</Th>
                        <Th className="px-3 text-right">Payload</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {pagedLogs.length === 0 ? (
                        <Tr>
                          <Td colSpan={7} className="text-center py-8 text-xs text-muted">
                            Nenhum evento localizado.
                          </Td>
                        </Tr>
                      ) : (
                        pagedLogs.map((log) => (
                          <Tr key={log.id} className="hover:bg-paper/40 transition-colors">
                            <Td className="px-3 text-[11px] text-muted whitespace-nowrap">
                              {new Date(log.occurred_at).toLocaleString("pt-BR")}
                            </Td>
                            <Td className="px-3 max-w-[140px]">
                              <div className="font-semibold text-xs text-ink truncate" title={log.actor_name || undefined}>{log.actor_name}</div>
                              <div className="text-[10px] text-muted font-mono truncate">{log.request_id || "—"}</div>
                            </Td>
                            <Td className="px-3 max-w-[190px]">
                              <code className="rounded bg-paper px-1.5 py-0.5 font-mono text-[11px] font-semibold text-green border border-line inline-block max-w-full truncate" title={log.action || undefined}>
                                {log.action}
                              </code>
                            </Td>
                            <Td className="px-3 hidden xl:table-cell text-[11px] text-muted font-mono max-w-[140px] truncate" title={log.resource_type || undefined}>{log.resource_type}</Td>
                            <Td className="px-3 text-xs font-medium text-ink max-w-[140px] truncate" title={log.tenant_name || "Plataforma Global"}>{log.tenant_name || "Plataforma Global"}</Td>
                            <Td className="px-3 whitespace-nowrap">{getResultBadge(log.result)}</Td>
                            <Td className="px-3 text-right whitespace-nowrap">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedLog(log)}
                                className="text-xs text-green hover:underline h-7 px-2 whitespace-nowrap"
                              >
                                <Code2 className="h-3.5 w-3.5 mr-1" /> Inspecionar
                              </Button>
                            </Td>
                          </Tr>
                        ))
                      )}
                    </Tbody>
                  </Table>
                </CardContent>
                {totalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-line text-xs">
                    <span className="text-muted">Página {safePage} de {totalPages}</span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" /> Anterior
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Próxima <ChevronRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}

          {activeTab === "demands" && (
            <Card>
              <CardHeader><CardTitle>Logs Operacionais de Demandas</CardTitle></CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <Thead>
                    <Tr><Th>Data</Th><Th>Organização</Th><Th>Evento / Transição</Th><Th>Observação</Th></Tr>
                  </Thead>
                  <Tbody>
                    {opLogs.demandEvents.map((ev) => (
                      <Tr key={ev.id}>
                        <Td className="text-xs text-muted whitespace-nowrap">{new Date(ev.created_at).toLocaleString("pt-BR")}</Td>
                        <Td className="text-xs font-semibold text-ink">{ev.organization_name}</Td>
                        <Td className="text-xs font-mono text-green">
                          {ev.event_type} {ev.from_status ? `(${ev.from_status} → ${ev.to_status})` : ev.to_status ? `(${ev.to_status})` : ""}
                        </Td>
                        <Td className="text-xs text-muted">{ev.note || "—"}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </CardContent>
            </Card>
          )}

          {activeTab === "signatures" && (
            <Card>
              <CardHeader><CardTitle>Logs Criptográficos Assinatura 360°</CardTitle></CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <Thead>
                    <Tr><Th>Timestamp</Th><Th>Organização</Th><Th>Evento</Th><Th>Event Hash (SHA-256)</Th></Tr>
                  </Thead>
                  <Tbody>
                    {opLogs.signatureEvents.map((ev) => (
                      <Tr key={ev.id}>
                        <Td className="text-xs text-muted whitespace-nowrap">{new Date(ev.timestamp).toLocaleString("pt-BR")}</Td>
                        <Td className="text-xs font-semibold text-ink">{ev.organization_name}</Td>
                        <Td><Badge variant="blue">{ev.event_type}</Badge></Td>
                        <Td className="text-[11px] font-mono text-muted">{ev.event_hash}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </CardContent>
            </Card>
          )}

          {activeTab === "vault" && (
            <Card>
              <CardHeader><CardTitle>Concessões do Cofre de Denúncias</CardTitle></CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <Thead>
                    <Tr><Th>Concessão</Th><Th>Organização</Th><Th>Justificativa</Th><Th>Expira / Status</Th></Tr>
                  </Thead>
                  <Tbody>
                    {opLogs.reportGrants.map((g) => (
                      <Tr key={g.id}>
                        <Td className="text-xs text-muted whitespace-nowrap">{new Date(g.granted_at).toLocaleString("pt-BR")}</Td>
                        <Td className="text-xs font-semibold text-ink">{g.organization_name}</Td>
                        <Td className="text-xs text-ink">{g.justification}</Td>
                        <Td className="text-xs">
                          {g.revoked_at ? (
                            <Badge variant="red">Revogado</Badge>
                          ) : new Date(g.expires_at) < new Date() ? (
                            <Badge variant="neutral">Expirado</Badge>
                          ) : (
                            <Badge variant="green">Ativo até {new Date(g.expires_at).toLocaleString("pt-BR")}</Badge>
                          )}
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </CardContent>
            </Card>
          )}

          {activeTab === "whatsapp" && (
            <Card>
              <CardHeader><CardTitle>Logs de Disparo WhatsApp</CardTitle></CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <Thead>
                    <Tr><Th>Data</Th><Th>Organização</Th><Th>Telefone</Th><Th>Status</Th><Th>Erro</Th></Tr>
                  </Thead>
                  <Tbody>
                    {opLogs.whatsappQueue.map((q) => (
                      <Tr key={q.id}>
                        <Td className="text-xs text-muted whitespace-nowrap">{new Date(q.created_at).toLocaleString("pt-BR")}</Td>
                        <Td className="text-xs font-semibold text-ink">{q.organization_name}</Td>
                        <Td className="text-xs font-mono">{q.phone}</Td>
                        <Td><Badge variant={q.status === "sent" ? "green" : q.status === "failed" ? "red" : "amber"}>{q.status}</Badge></Td>
                        <Td className="text-xs text-red">{q.last_error || "—"}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Modal: Metadata Inspector */}
      <Modal
        isOpen={!!selectedLog}
        onClose={() => setSelectedLog(null)}
        title={`Detalhes do Evento: ${selectedLog?.action}`}
        description={`Request ID: ${selectedLog?.request_id || "N/D"} · Ocorrido em ${selectedLog?.occurred_at}`}
        size="lg"
      >
        {selectedLog && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded border border-line p-3 bg-paper/40">
                <span className="text-muted block">Operador:</span>
                <span className="font-bold text-ink">{selectedLog.actor_name}</span>
              </div>
              <div className="rounded border border-line p-3 bg-paper/40">
                <span className="text-muted block">Resultado:</span>
                <span className="font-bold uppercase text-ink">{selectedLog.result}</span>
              </div>
            </div>
            <div>
              <span className="text-xs font-bold text-ink block mb-1">Metadados Minimizados (JSON LGPD):</span>
              <pre className="rounded border border-line bg-ink text-emerald-400 p-4 font-mono text-xs overflow-x-auto max-h-60">
                {JSON.stringify(selectedLog.metadata_minimized, null, 2)}
              </pre>
            </div>
            <div className="flex justify-end pt-2">
              <Button variant="primary" size="sm" onClick={() => setSelectedLog(null)}>Fechar</Button>
            </div>
          </div>
        )}
      </Modal>
    </MasterShell>
  );
}
