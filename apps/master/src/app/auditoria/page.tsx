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
import {
  Search,
  Code2,
  Download,
} from "lucide-react";
import { MasterShell } from "../../components/master-shell";
import { listAuditEventsAction } from "../../lib/actions/control-plane";

function csvCell(val: unknown): string {
  const str = String(val ?? "").replace(/"/g, '""');
  return `"${str}"`;
}

export default function AdministrativeAuditPage() {
  const [logs, setLogs] = useState<PlatformAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [resultFilter, setResultFilter] = useState<string>("all");
  const [selectedLog, setSelectedLog] = useState<PlatformAuditEvent | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listAuditEventsAction();
      if (!res.success) {
        setLoadError(res.error);
        setLoading(false);
        return;
      }
      setLogs(res.data as PlatformAuditEvent[]);
    } catch {
      setLoadError("Erro ao carregar trilha de auditoria.");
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
    return matchesSearch && matchesResult;
  });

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

  const getResultBadge = (result: string) => {
    switch (result) {
      case "success":
        return (
          <Badge variant="green" dot>
            Sucesso
          </Badge>
        );
      case "denied":
        return (
          <Badge variant="red" dot>
            Negado (Bloqueio)
          </Badge>
        );
      case "failure":
        return (
          <Badge variant="amber" dot>
            Falha
          </Badge>
        );
      default:
        return <Badge variant="neutral">{result}</Badge>;
    }
  };

  return (
    <MasterShell
      title="Trilha de Auditoria Administrativa (Audit Trail)"
      subtitle="Registro imutável e append-only de todas as operações realizadas por administradores no Control Plane"
      badgeText="Append-Only Audit Vault"
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={filteredLogs.length === 0}
          onClick={handleExportCsv}
          className="text-xs"
        >
          <Download className="h-3.5 w-3.5 mr-1" />
          Exportar Relatório (CSV)
        </Button>
      }
    >
      <NoticeBanner variant="institutional">
        <strong>Garantia de Integridade e LGPD:</strong> Esta trilha consulta diretamente <code>platform_audit_events</code> no Control Plane sem permissão de alteração ou exclusão.
      </NoticeBanner>

      {/* Filter and Search Bar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
              <input
                type="text"
                placeholder="Filtrar por ação, administrador, recurso ou inquilino..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-10 w-full pl-9 pr-4 rounded-md border border-line bg-white text-xs text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-green"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={resultFilter}
                onChange={(e) => setResultFilter(e.target.value)}
                className="h-10 rounded-md border border-line bg-white px-3 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-green"
              >
                <option value="all">Todos os Resultados</option>
                <option value="success">Sucesso</option>
                <option value="denied">Negado (Bloqueado)</option>
                <option value="failure">Falha Técnica</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <Card>
          <CardContent className="p-4">
            <SkeletonLoader variant="table-row" count={5} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <ErrorState
          title="Erro ao carregar trilha de auditoria"
          message={loadError}
          retryLabel="Tentar novamente"
          onRetry={loadLogs}
        />
      ) : (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Eventos de Auditoria Recentes</CardTitle>
              <p className="text-xs text-muted mt-0.5">
                Exibindo {filteredLogs.length} de {logs.length} eventos no cofre imutável
              </p>
            </div>
            <Badge variant="green" dot>Vault Sincronizado</Badge>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <Thead>
                <Tr>
                  <Th>Data / Hora</Th>
                  <Th>Operador Responsável</Th>
                  <Th>Ação Executada</Th>
                  <Th>Recurso Afetado</Th>
                  <Th>Inquilino (Tenant)</Th>
                  <Th>Resultado</Th>
                  <Th className="text-right">Payload</Th>
                </Tr>
              </Thead>
              <Tbody>
                {filteredLogs.length === 0 ? (
                  <Tr>
                    <Td colSpan={7} className="text-center py-8 text-xs text-muted">
                      Nenhum evento de auditoria registrado até o momento.
                    </Td>
                  </Tr>
                ) : (
                  filteredLogs.map((log) => (
                    <Tr key={log.id} className="hover:bg-paper/40 transition-colors">
                      <Td className="text-xs text-muted whitespace-nowrap">
                        {new Date(log.occurred_at).toLocaleString("pt-BR")}
                      </Td>
                      <Td>
                        <div className="font-semibold text-xs text-ink">{log.actor_name}</div>
                        <div className="text-[10px] text-muted font-mono">{log.request_id || "—"}</div>
                      </Td>
                      <Td>
                        <code className="rounded bg-paper px-2 py-0.5 font-mono text-xs font-semibold text-green border border-line">
                          {log.action}
                        </code>
                      </Td>
                      <Td className="text-xs text-muted font-mono">
                        {log.resource_type}
                      </Td>
                      <Td className="text-xs font-medium text-ink">
                        {log.tenant_name || "Plataforma Global"}
                      </Td>
                      <Td>{getResultBadge(log.result)}</Td>
                      <Td className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedLog(log)}
                          className="text-xs text-green hover:underline h-7 px-2"
                        >
                          <Code2 className="h-3.5 w-3.5 mr-1" />
                          Inspecionar
                        </Button>
                      </Td>
                    </Tr>
                  ))
                )}
              </Tbody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Modal: Minimized Metadata JSON Inspector */}
      <Modal
        isOpen={!!selectedLog}
        onClose={() => setSelectedLog(null)}
        title={`Detalhes do Evento de Auditoria: ${selectedLog?.action}`}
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
              <span className="text-xs font-bold text-ink block mb-1">
                Metadados Minimizados (JSON LGPD):
              </span>
              <pre className="rounded border border-line bg-ink text-emerald-400 p-4 font-mono text-xs overflow-x-auto max-h-60">
                {JSON.stringify(selectedLog.metadata_minimized, null, 2)}
              </pre>
            </div>

            <div className="flex justify-end pt-2">
              <Button variant="primary" size="sm" onClick={() => setSelectedLog(null)}>
                Fechar
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </MasterShell>
  );
}
