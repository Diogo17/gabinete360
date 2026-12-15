"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../components/client-shell";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  FilterChip,
  Button,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Avatar,
  Modal,
  Input,
  Textarea,
  Select,
  SkeletonLoader,
  EmptyState,
  ErrorState,
} from "@gabinete360/ui";
import {
  Inbox,
  Plus,
  Search,
  Filter,
  Clock,
  MapPin,
  User,
  ArrowRight,
  CheckCircle,
  AlertTriangle,
  FolderOpen,
  RefreshCw,
  FileText,
} from "lucide-react";
import { type DemoDemand } from "../../lib/types/domain";
import { demandSchema, validateForm } from "../../lib/validation/schemas";
import { createDemandAction, getDemandsAction, updateDemandStatusAction } from "../../lib/actions/demands";

export default function DemandasPage() {
  const [demands, setDemands] = useState<DemoDemand[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [uiState, setUiState] = useState<"normal" | "loading" | "empty" | "error">("loading");
  const [actionError, setActionError] = useState<string | null>(null);

  const loadDemands = useCallback(async () => {
    setUiState("loading");
    setActionError(null);
    try {
      const res = await getDemandsAction();
      if (!res.success) {
        setUiState("error");
        return;
      }
      const mapped: DemoDemand[] = (res.data || []).map((d: any) => ({
        id: d.id,
        organization_id: d.organization_id,
        workspace_id: d.workspace_id,
        protocol: d.protocol || `DEM-${d.id.slice(0, 8).toUpperCase()}`,
        citizen_name: d.requester_name || d.citizen_name || "Munícipe",
        preferred_channel: d.source_channel === "portal" ? "in_person" : "whatsapp",
        title: d.title,
        description: d.description || "",
        category: (d.demand_categories?.category_key || d.category_key || "outros") as any,
        priority: (d.priority || "medium") as any,
        status: d.status as any,
        classification: (d.classification || "internal") as any,
        neighborhood: d.location_text || "Não informado",
        location_text: d.location_text || "Não informado",
        assigned_to: d.demand_assignments?.[0]?.membership_id || "",
        assigned_name: d.demand_assignments?.some((a: any) => !a.ended_at) ? "Atribuída" : "Equipe",
        due_at: d.due_at || new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
        events: [],
        created_at: d.created_at,
        updated_at: d.updated_at || d.created_at,
      }));
      setDemands(mapped);
      setUiState(mapped.length === 0 ? "empty" : "normal");
    } catch {
      setUiState("error");
    }
  }, []);

  useEffect(() => {
    loadDemands();
  }, [loadDemands]);
  const [selectedDemand, setSelectedDemand] = useState<DemoDemand | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);

  // Form State
  const [title, setTitle] = useState("");
  const [citizenName, setCitizenName] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [category, setCategory] = useState("iluminacao");
  const [priority, setPriority] = useState("normal");
  const [description, setDescription] = useState("");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const filteredDemands = demands.filter((d) => {
    const matchSearch =
      d.title.toLowerCase().includes(search.toLowerCase()) ||
      d.protocol.toLowerCase().includes(search.toLowerCase()) ||
      d.citizen_name.toLowerCase().includes(search.toLowerCase()) ||
      d.neighborhood.toLowerCase().includes(search.toLowerCase());

    const matchStatus =
      statusFilter === "all" ||
      (statusFilter === "pending" && (d.status === "received" || d.status === "in_progress" || d.status === "waiting")) ||
      (statusFilter === "resolved" && d.status === "resolved") ||
      d.status === statusFilter;

    const matchCategory = categoryFilter === "all" || d.category === categoryFilter;

    return matchSearch && matchStatus && matchCategory;
  });

  const handleCreateDemand = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = validateForm(demandSchema, {
      title,
      category,
      priority,
      citizen_name: citizenName || "Munícipe Não Identificado",
      neighborhood,
      description: description || "Solicitação registrada no gabinete.",
      status: "received",
    });

    if (!result.success) {
      setFormErrors(result.errors);
      return;
    }

    setIsSubmitting(true);

    try {
      // 1. Grava diretamente no Supabase via Server Action
      const saveResult = await createDemandAction({
        title,
        description,
        citizen_name: citizenName,
        citizen_neighborhood: neighborhood,
        category_key: category,
        priority: priority === "normal" ? "medium" : (priority as any),
      });

      if (!saveResult.success) {
        setFormErrors({
          submit: saveResult.error || "Não foi possível gravar o atendimento no banco de dados.",
        });
        return;
      }

      const persistedId = saveResult.data?.id || saveResult.data?.demand_id;
      const protocolCode =
        saveResult.data?.protocol ||
        (persistedId ? `DEM-${String(persistedId).slice(0, 8).toUpperCase()}` : `DEM-${Date.now().toString().slice(-6)}`);

      const newDemand: DemoDemand = {
        id: persistedId,
        organization_id: saveResult.data?.organization_id || "",
        workspace_id: saveResult.data?.workspace_id || "",
        protocol: protocolCode,
        citizen_name: citizenName || "Munícipe Geral",
        preferred_channel: "whatsapp",
        title,
        description,
        category: category as any,
        priority: (priority === "normal" ? "medium" : priority) as any,
        status: "received",
        classification: "internal",
        neighborhood,
        location_text: neighborhood,
        assigned_to: "",
        assigned_name: "Equipe",
        due_at: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
        events: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      setDemands([newDemand, ...demands]);
      setUiState("normal");
      setIsNewModalOpen(false);
      setTitle("");
      setCitizenName("");
      setDescription("");
      setFormErrors({});
    } catch (err) {
      setFormErrors({
        submit: err instanceof Error ? err.message : "Erro ao persistir demanda.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusChange = async (id: string, newStatus: DemoDemand["status"]) => {
    setActionError(null);
    const previous = demands;
    const previousSelected = selectedDemand;

    setDemands((prev) =>
      prev.map((d) => (d.id === id ? { ...d, status: newStatus, updated_at: new Date().toISOString() } : d))
    );
    if (selectedDemand && selectedDemand.id === id) {
      setSelectedDemand((prev) => (prev ? { ...prev, status: newStatus } : null));
    }

    const res = await updateDemandStatusAction(id, newStatus);
    if (!res.success) {
      setDemands(previous);
      setSelectedDemand(previousSelected);
      setActionError(res.error || "Não foi possível atualizar o status da demanda.");
    }
  };

  const getStatusBadge = (status: DemoDemand["status"]) => {
    switch (status) {
      case "received":
        return <Badge variant="green">Recebido</Badge>;
      case "in_progress":
        return <Badge variant="amber">Em andamento</Badge>;
      case "waiting":
        return <Badge variant="blue">Aguardando órgão</Badge>;
      case "resolved":
        return <Badge variant="green">Concluído</Badge>;
      default:
        return <Badge variant="neutral">{status}</Badge>;
    }
  };

  const getPriorityBadge = (priority: DemoDemand["priority"]) => {
    switch (priority) {
      case "urgent":
        return <Badge variant="red">Urgente</Badge>;
      case "high":
        return <Badge variant="red">Alta</Badge>;
      case "medium":
      case "normal":
        return <Badge variant="amber">Média</Badge>;
      case "low":
        return <Badge variant="neutral">Baixa</Badge>;
      default:
        return null;
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Atendimentos e Demandas", current: true },
      ]}
      topbarActions={
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Novo Atendimento
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Cabeçalho do Módulo */}
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Inbox className="h-4 w-4 shrink-0" />
            <span>
              <strong>Módulo de Demandas e Atendimentos</strong> — Gestão centralizada de solicitações de munícipes com protocolos auditáveis.
            </span>
          </div>
          <Button size="sm" variant="ghost" onClick={loadDemands} className="whitespace-nowrap shrink-0">
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Atualizar
          </Button>
        </div>

        {actionError && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between gap-2">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        {/* Barra de Filtros e Busca */}
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
                <input
                  type="text"
                  placeholder="Pesquisar por assunto, munícipe, protocolo (#AT-...) ou bairro..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 border border-line rounded-lg text-sm bg-white focus:outline-none focus:ring-1 focus:ring-green"
                />
              </div>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Filtrar por categoria"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="min-w-[200px]"
                  options={[
                    { value: "all", label: "Todas as Categorias" },
                    { value: "iluminacao", label: "Iluminação Pública" },
                    { value: "saude", label: "Saúde / UBS" },
                    { value: "educacao", label: "Educação / Escolas" },
                    { value: "zeladoria", label: "Zeladoria / Pavimentação" },
                    { value: "saneamento", label: "Saneamento Básico" },
                    { value: "transporte", label: "Transporte / Trânsito" },
                    { value: "seguranca", label: "Segurança" },
                    { value: "outros", label: "Outros Assuntos" },
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-line overflow-x-auto text-xs">
              <span className="text-muted font-medium mr-1 flex items-center gap-1">
                <Filter className="h-3 w-3" /> Status:
              </span>
              <FilterChip label={`Todas (${demands.length})`} active={statusFilter === "all"} onClick={() => setStatusFilter("all")} />
              <FilterChip
                label={`Pendentes (${demands.filter((d) => d.status === "received" || d.status === "in_progress" || d.status === "waiting").length})`}
                active={statusFilter === "pending"}
                onClick={() => setStatusFilter("pending")}
              />
              <FilterChip
                label={`Em Andamento (${demands.filter((d) => d.status === "in_progress").length})`}
                active={statusFilter === "in_progress"}
                onClick={() => setStatusFilter("in_progress")}
              />
              <FilterChip
                label={`Aguardando Órgão (${demands.filter((d) => d.status === "waiting").length})`}
                active={statusFilter === "waiting"}
                onClick={() => setStatusFilter("waiting")}
              />
              <FilterChip
                label={`Concluídas (${demands.filter((d) => d.status === "resolved").length})`}
                active={statusFilter === "resolved"}
                onClick={() => setStatusFilter("resolved")}
              />
            </div>
          </CardContent>
        </Card>

        {/* Estados Especiais */}
        {uiState === "loading" && (
          <div className="space-y-3">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        )}

        {uiState === "empty" && (
          <EmptyState
            title="Nenhum atendimento encontrado"
            description="Não há demandas registradas com os filtros selecionados ou no gabinete atual."
            actionLabel="Criar Nova Demanda"
            onAction={() => setIsNewModalOpen(true)}
          />
        )}

        {uiState === "error" && (
          <ErrorState
            title="Falha ao carregar atendimentos"
            message="Ocorreu um erro ao sincronizar com a base operacional. Tente novamente."
            retryLabel="Tentar Novamente"
            onRetry={loadDemands}
          />
        )}

        {/* Tabela Principal */}
        {uiState === "normal" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className={selectedDemand ? "lg:col-span-2" : "lg:col-span-3"}>
              <Card>
                <CardHeader className="py-3 px-4 border-b border-line flex flex-row items-center justify-between">
                  <CardTitle className="text-sm font-semibold">
                    Lista de Atendimentos ({filteredDemands.length})
                  </CardTitle>
                </CardHeader>
                {/* Visualização Tabela para Telas Médias e Grandes */}
                <div className="hidden sm:block overflow-x-auto">
                  <Table>
                    <Thead>
                      <Tr>
                        <Th>Protocolo / Assunto</Th>
                        <Th>Munícipe / Bairro</Th>
                        <Th>Prioridade</Th>
                        <Th>Responsável</Th>
                        <Th>Status</Th>
                        <Th className="text-right">Ação</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {filteredDemands.map((demand) => (
                        <Tr
                          key={demand.id}
                          className={`cursor-pointer hover:bg-paper/50 ${
                            selectedDemand?.id === demand.id ? "bg-mint/30 font-medium" : ""
                          }`}
                          onClick={() => setSelectedDemand(demand)}
                        >
                          <Td>
                            <div className="font-semibold text-ink text-sm">{demand.title}</div>
                            <div className="text-xs text-muted font-mono">{demand.protocol}</div>
                          </Td>
                          <Td>
                            <div className="text-xs text-ink font-medium">{demand.citizen_name}</div>
                            <div className="text-[11px] text-muted flex items-center gap-1">
                              <MapPin className="h-3 w-3" /> {demand.neighborhood}
                            </div>
                          </Td>
                          <Td>{getPriorityBadge(demand.priority)}</Td>
                          <Td>
                            <div className="flex items-center gap-1.5 text-xs">
                              <Avatar name={demand.assigned_name || "Ana Souza"} size="xs" />
                              <span>{demand.assigned_name || "Ana Souza"}</span>
                            </div>
                          </Td>
                          <Td>{getStatusBadge(demand.status)}</Td>
                          <Td className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDemand(demand);
                              }}
                            >
                              Ver Detalhes
                            </Button>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                </div>

                {/* Visualização em Cards para Mobile */}
                <div className="sm:hidden divide-y divide-line">
                  {filteredDemands.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted">
                      Nenhum atendimento encontrado.
                    </div>
                  ) : (
                    filteredDemands.map((demand) => (
                      <div
                        key={demand.id}
                        onClick={() => setSelectedDemand(demand)}
                        className={`p-3.5 flex flex-col gap-2.5 transition-colors cursor-pointer ${
                          selectedDemand?.id === demand.id ? "bg-mint/40 border-l-4 border-green" : "hover:bg-paper/60 active:bg-mint/20"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-green">
                            {demand.protocol}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {getPriorityBadge(demand.priority)}
                            {getStatusBadge(demand.status)}
                          </div>
                        </div>

                        <div className="font-semibold text-sm text-ink leading-snug">
                          {demand.title}
                        </div>

                        <div className="flex items-center justify-between text-xs text-muted pt-1 border-t border-line/60">
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3 text-muted" />
                            {demand.neighborhood}
                          </span>
                          <span className="font-medium text-ink">
                            {demand.citizen_name}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Card>
            </div>

            {/* Painel Lateral de Detalhes da Demanda Selecionada */}
            {selectedDemand && (
              <div className="lg:col-span-1">
                <Card className="sticky top-20 border-green/30 shadow-sm">
                  <CardHeader className="py-3 px-4 border-b border-line bg-mint/20 flex flex-row items-center justify-between">
                    <div>
                      <div className="text-[11px] font-mono text-green font-bold">{selectedDemand.protocol}</div>
                      <CardTitle className="text-sm font-semibold text-ink">{selectedDemand.title}</CardTitle>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedDemand(null)}>
                      ✕
                    </Button>
                  </CardHeader>
                  <CardContent className="p-4 space-y-4 text-xs">
                    <div>
                      <div className="text-muted font-medium mb-1">Status do Atendimento:</div>
                      <div className="flex items-center gap-2">
                        {getStatusBadge(selectedDemand.status)}
                        {getPriorityBadge(selectedDemand.priority)}
                      </div>
                    </div>

                    <div>
                      <div className="text-muted font-medium mb-1">Descrição do Munícipe:</div>
                      <p className="p-2.5 bg-paper rounded border border-line text-ink leading-relaxed">
                        {selectedDemand.description}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2 bg-paper rounded border border-line">
                        <span className="text-muted block text-[10px]">Munícipe:</span>
                        <strong className="text-ink">{selectedDemand.citizen_name}</strong>
                      </div>
                      <div className="p-2 bg-paper rounded border border-line">
                        <span className="text-muted block text-[10px]">Localidade:</span>
                        <strong className="text-ink">{selectedDemand.neighborhood}</strong>
                      </div>
                      <div className="p-2 bg-paper rounded border border-line">
                        <span className="text-muted block text-[10px]">Responsável:</span>
                        <strong className="text-ink">{selectedDemand.assigned_name || "Equipe"}</strong>
                      </div>
                      <div className="p-2 bg-paper rounded border border-line">
                        <span className="text-muted block text-[10px]">Categoria:</span>
                        <strong className="text-ink capitalize">{selectedDemand.category}</strong>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-line space-y-2">
                      <div className="text-muted font-medium text-[11px]">Ações Rápidas:</div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleStatusChange(selectedDemand.id, "in_progress")}
                        >
                          Em Andamento
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleStatusChange(selectedDemand.id, "waiting")}
                        >
                          Aguardar Órgão
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          className="col-span-2"
                          onClick={() => handleStatusChange(selectedDemand.id, "resolved")}
                        >
                          Marcar como Concluída
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal de Criação de Atendimento */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Registrar Novo Atendimento"
      >
        <form onSubmit={handleCreateDemand} className="space-y-4 text-xs">
          {formErrors.submit && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">
              {formErrors.submit}
            </div>
          )}
          <div>
            <label className="font-semibold block mb-1">Assunto / Título *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Solicitação de recapeamento na Av. Brasil"
              error={formErrors.title}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Nome do Munícipe *</label>
              <Input
                value={citizenName}
                onChange={(e) => setCitizenName(e.target.value)}
                placeholder="Ex.: Carlos Alberto Souza"
                error={formErrors.citizen_name}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Bairro / Região *</label>
              <Input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Ex.: Centro ou Comunidade Rural"
                error={formErrors.neighborhood}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Categoria *</label>
              <Select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                options={[
                  { value: "iluminacao", label: "Iluminação Pública" },
                  { value: "saude", label: "Saúde / Posto" },
                  { value: "educacao", label: "Educação / Creche" },
                  { value: "zeladoria", label: "Zeladoria / Limpeza" },
                  { value: "saneamento", label: "Saneamento / Esgoto" },
                  { value: "transporte", label: "Transporte / Trânsito" },
                  { value: "seguranca", label: "Segurança Comunitária" },
                  { value: "outros", label: "Outros" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prioridade *</label>
              <Select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                options={[
                  { value: "low", label: "Baixa" },
                  { value: "normal", label: "Normal" },
                  { value: "medium", label: "Média" },
                  { value: "high", label: "Alta" },
                  { value: "urgent", label: "Urgente" },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Descrição Detalhada</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descreva a reivindicação do munícipe, ponto de referência e encaminhamento prévio..."
              rows={3}
              error={formErrors.description}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Gravando no Supabase..." : "Salvar Atendimento"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
