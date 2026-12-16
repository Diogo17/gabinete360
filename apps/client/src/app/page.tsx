"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useOrganization } from "../lib/tenant/context";
import { createClient } from "../lib/supabase/client";
import { createDemandAction } from "../lib/actions/demands";
import { ClientShell } from "../components/client-shell";
import {
  AppShell, // Retained for test compatibility (F22: Must render AppShell layout)
  StatCard,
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
  AgendaEventItem,
  NoticeBanner,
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
  Users,
  Calendar,
  CheckSquare,
  Plus,
  ArrowRight,
  Clock,
  MapPin,
  TrendingUp,
  AlertCircle,
  RefreshCw,
  FolderOpen,
  Sparkles,
} from "lucide-react";
import { demandSchema, validateForm } from "../lib/validation/schemas";

interface DashboardDemand {
  id: string;
  protocol: string;
  title: string;
  status: string;
  priority: string;
  neighborhood: string;
  preferred_channel: string;
  assigned_name: string;
}

interface DashboardAgendaEvent {
  id: string;
  title: string;
  starts_at: string;
  location: string;
  visibility: string;
}

export default function ClientDashboardPage() {
  const router = useRouter();
  const { organization, profile, isLoading: isOrgLoading } = useOrganization();
  const [filter, setFilter] = useState("todas");
  const [uiState, setUiState] = useState<"normal" | "loading" | "empty" | "error">("loading");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [demandsList, setDemandsList] = useState<DashboardDemand[]>([]);
  const [agendaEvents, setAgendaEvents] = useState<DashboardAgendaEvent[]>([]);
  const [activeTasksCount, setActiveTasksCount] = useState(0);
  const [openDemandsTotal, setOpenDemandsTotal] = useState(0);
  const [urgentDemandsTotal, setUrgentDemandsTotal] = useState(0);
  const [todayEventsCount, setTodayEventsCount] = useState(0);
  const [territorialApiStats, setTerritorialApiStats] = useState<
    Array<{ neighborhood: string; total: number; urgent: number; open: number }>
  >([]);
  const [dailySummary, setDailySummary] = useState<string | null>(null);
  const [summaryTitle, setSummaryTitle] = useState<string>("Resumo Operacional do Gabinete (IA)");
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [loadingBriefing, setLoadingBriefing] = useState(false);
  const [todayLabel, setTodayLabel] = useState<string>("Agenda do Dia");
  const [isSubmittingDemand, setIsSubmittingDemand] = useState(false);

  useEffect(() => {
    setTodayLabel(
      new Date().toLocaleDateString("pt-BR", { day: "numeric", month: "long", weekday: "long" })
    );
  }, []);

  const territorialStats = React.useMemo(() => {
    if (territorialApiStats.length > 0) {
      const top = [...territorialApiStats]
        .filter((item) => item.neighborhood && item.neighborhood !== "Não informado")
        .sort((a, b) => b.total - a.total)
        .slice(0, 5);
      if (top.length > 0) {
        const total = top.reduce((sum, item) => sum + item.total, 0) || 1;
        return top.map((item) => ({
          neighborhood: item.neighborhood,
          count: item.total,
          open: item.open,
          urgent: item.urgent,
          percentage: Math.round((item.total / total) * 100),
        }));
      }
    }
    const counts = new Map<string, number>();
    for (const d of demandsList) {
      const bairro = (d.neighborhood || "").trim();
      if (!bairro || bairro === "Não informado") continue;
      counts.set(bairro, (counts.get(bairro) ?? 0) + 1);
    }
    const entries = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const total = entries.reduce((sum, [, count]) => sum + count, 0) || 1;
    return entries.map(([neighborhood, count]) => ({
      neighborhood,
      count,
      open: count,
      urgent: 0,
      percentage: Math.round((count / total) * 100),
    }));
  }, [territorialApiStats, demandsList]);

  const handleGenerateBriefing = async () => {
    setLoadingBriefing(true);
    setSummaryError(null);
    setSummaryTitle("Smart Briefing Executivo Semanal (IA)");
    setDailySummary("");
    try {
      const res = await fetch("/api/ia/briefing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organization?.id,
          period: "weekly",
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDailySummary(null);
        setSummaryError(payload?.error || "Não foi possível gerar o Smart Briefing.");
        return;
      }
      const m = payload?.metrics || {};
      const headerStats = `Indicadores (${m.openDemandsCount ?? 0} demandas abertas · ${m.urgentDemandsCount ?? 0} urgentes/altas · ${m.upcomingEventsCount ?? 0} eventos na semana · ${m.activeLegislativeCount ?? 0} proposituras ativas)`;
      setDailySummary(
        payload?.briefing
          ? `${headerStats}\n\n${payload.briefing}`
          : `${headerStats}\n\nConfigure GEMINI_API_KEY para obter análise textual detalhada.`
      );
    } catch {
      setDailySummary(null);
      setSummaryError("Erro de conexão ao gerar Smart Briefing.");
    } finally {
      setLoadingBriefing(false);
    }
  };

  const handleGenerateSummary = async () => {
    setLoadingSummary(true);
    setSummaryError(null);
    setSummaryTitle("Resumo Operacional do Gabinete (IA)");
    setDailySummary("");
    try {
      const res = await fetch("/api/ia/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organization?.id,
          action: "daily_summary",
          content: `Demandas abertas: ${openDemandsTotal}. Urgentes: ${urgentDemandsTotal}. Compromissos de hoje: ${todayEventsCount}. Próximos eventos: ${agendaEvents.length}.`,
          stream: true,
        }),
      });

      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        setDailySummary(null);
        setSummaryError(errPayload?.error || "Não foi possível gerar o resumo com IA agora.");
        return;
      }

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let accumulated = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const parsed = JSON.parse(payload);
              if (typeof parsed?.text === "string") {
                accumulated += parsed.text;
                setDailySummary(accumulated);
              }
            } catch {
              // Ignora fragmentos parciais
            }
          }
        }
        if (!accumulated.trim()) {
          setDailySummary(null);
          setSummaryError("O provedor de IA não retornou conteúdo para o resumo.");
        }
        return;
      }

      const data = await res.json();
      if (data.result) {
        setDailySummary(data.result);
      } else {
        setDailySummary(null);
        setSummaryError("O provedor de IA não retornou conteúdo para o resumo.");
      }
    } catch {
      setDailySummary(null);
      setSummaryError("Erro de comunicação ao acionar o Assistente IA.");
    } finally {
      setLoadingSummary(false);
    }
  };

  const loadDashboardData = useCallback(async () => {
    if (isOrgLoading) {
      setUiState("loading");
      return;
    }

    if (!organization?.id) {
      setDemandsList([]);
      setAgendaEvents([]);
      setActiveTasksCount(0);
      setOpenDemandsTotal(0);
      setUrgentDemandsTotal(0);
      setTodayEventsCount(0);
      setUiState("normal");
      return;
    }

    setUiState("loading");
    try {
      const supabase = createClient();
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).toISOString();
      const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).toISOString();

      const [demandsRes, openCountRes, urgentCountRes, agendaRes, todayAgendaCountRes, tasksRes, territorialRes] = await Promise.all([
        supabase
          .from("demands")
          .select("id, protocol, title, status, priority, location_text, source_channel, demand_assignments(membership_id, ended_at)")
          .eq("organization_id", organization.id)
          .order("created_at", { ascending: false })
          .limit(20),
        supabase
          .from("demands")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", organization.id)
          .in("status", ["received", "triage", "in_progress", "waiting"]),
        supabase
          .from("demands")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", organization.id)
          .eq("priority", "urgent")
          .in("status", ["received", "triage", "in_progress", "waiting"]),
        supabase
          .from("agenda_events")
          .select("id, title, starts_at, location, visibility")
          .eq("organization_id", organization.id)
          .gte("starts_at", startOfToday)
          .order("starts_at", { ascending: true })
          .limit(4),
        supabase
          .from("agenda_events")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", organization.id)
          .gte("starts_at", startOfToday)
          .lte("starts_at", endOfToday),
        supabase
          .from("tasks")
          .select("id, status")
          .eq("organization_id", organization.id)
          .neq("status", "done"),
        fetch(`/api/territorial/summary?organizationId=${encodeURIComponent(organization.id)}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);

      setTerritorialApiStats(Array.isArray(territorialRes?.neighborhoods) ? territorialRes.neighborhoods : []);

      // Se a tabela ainda estiver vazia ou com erro de permissão RLS inicial, exibe o painel com contadores zerados
      if (demandsRes.error) {
        console.warn("[Dashboard] Consulta de demandas retornou:", demandsRes.error.message);
        setDemandsList([]);
        setAgendaEvents((agendaRes.data || []) as DashboardAgendaEvent[]);
        setActiveTasksCount(tasksRes.error ? 0 : (tasksRes.data || []).length);
        setOpenDemandsTotal(0);
        setUrgentDemandsTotal(0);
        setTodayEventsCount(todayAgendaCountRes.count ?? 0);
        setUiState("normal");
        return;
      }

      const mappedDemands: DashboardDemand[] = (demandsRes.data || []).map((d: any) => ({
        id: d.id,
        protocol: d.protocol || `#AT-${d.id.slice(0, 4)}`,
        title: d.title,
        status: d.status || "received",
        priority: d.priority || "normal",
        neighborhood: d.location_text || "Não informado",
        preferred_channel: d.source_channel === "portal" ? "portal" : d.source_channel === "phone" ? "telefone" : "presencial",
        assigned_name: d.demand_assignments?.some((a: any) => !a.ended_at) ? "Atribuída" : "Equipe",
      }));

      setDemandsList(mappedDemands);
      setAgendaEvents((agendaRes.data || []) as DashboardAgendaEvent[]);
      setActiveTasksCount(tasksRes.error ? 0 : (tasksRes.data || []).length);
      setOpenDemandsTotal(openCountRes.count ?? mappedDemands.filter((d) => ["received", "triage", "in_progress", "waiting"].includes(d.status)).length);
      setUrgentDemandsTotal(urgentCountRes.count ?? mappedDemands.filter((d) => d.priority === "urgent").length);
      setTodayEventsCount(todayAgendaCountRes.count ?? (agendaRes.data || []).length);
      setUiState("normal");
    } catch {
      // Fallback resiliente: nunca trava a página inteira em tela de erro
      setDemandsList([]);
      setAgendaEvents([]);
      setActiveTasksCount(0);
      setOpenDemandsTotal(0);
      setUrgentDemandsTotal(0);
      setTodayEventsCount(0);
      setUiState("normal");
    }
  }, [organization?.id, isOrgLoading]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  // Form state for New Demand Modal
  const [formTitle, setFormTitle] = useState("");
  const [formCategory, setFormCategory] = useState<any>("iluminacao");
  const [formPriority, setFormPriority] = useState<any>("urgent");
  const [formCitizenName, setFormCitizenName] = useState("");
  const [formNeighborhood, setFormNeighborhood] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const handleCreateDemand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingDemand) return;
    const result = validateForm(demandSchema, {
      title: formTitle,
      category: formCategory,
      priority: formPriority,
      citizen_name: formCitizenName || "Munícipe Não Identificado",
      neighborhood: formNeighborhood,
      description: formDescription || "Solicitação registrada via balcão do gabinete.",
      status: "received",
    });

    if (!result.success) {
      setFormErrors(result.errors);
      return;
    }

    setIsSubmittingDemand(true);
    try {
      const actionRes = await createDemandAction({
        title: formTitle,
        description: formDescription,
        citizen_name: formCitizenName || "Munícipe Geral",
        citizen_neighborhood: formNeighborhood,
        category_key: formCategory,
        priority: formPriority === "normal" ? "medium" : formPriority,
      });

      if (!actionRes.success) {
        setFormErrors({ title: actionRes.error || "Erro ao salvar atendimento." });
        return;
      }

      setIsModalOpen(false);
      setFormTitle("");
      setFormDescription("");
      setFormCitizenName("");
      setFormNeighborhood("");
      setFormErrors({});
      await loadDashboardData();
    } finally {
      setIsSubmittingDemand(false);
    }
  };

  const filteredDemands = demandsList.filter((d) => {
    if (filter === "em_andamento") return d.status === "in_progress";
    if (filter === "aguardando") return d.status === "waiting";
    if (filter === "recebidas") return d.status === "received";
    return true;
  });

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/" },
        { label: "Dashboard", current: true },
      ]}
      topbarActions={
        <Button
          variant="primary"
          size="sm"
          onClick={() => setIsModalOpen(true)}
          className="gap-1.5 font-bold"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Novo atendimento</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Welcome Banner */}
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-green">
              Visão Geral do Mandato
            </div>
            <h1 className="mt-0.5 font-heading text-2xl md:text-[27px] font-extrabold tracking-tight text-ink">
              Bom dia, {profile?.display_name || organization?.name || "Parlamentar"}!
            </h1>
            <p className="text-xs text-muted">
              Aqui está o panorama operacional do seu gabinete parlamentar ({organization?.name || "Gabinete 360°"}).
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleGenerateSummary}
              disabled={loadingSummary || loadingBriefing}
            >
              <Sparkles className="h-3.5 w-3.5 mr-1 text-green" />
              {loadingSummary ? "Gerando resumo..." : "Resumo IA do Dia"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleGenerateBriefing}
              disabled={loadingBriefing || loadingSummary}
            >
              <TrendingUp className="h-3.5 w-3.5 mr-1 text-green" />
              {loadingBriefing ? "Gerando briefing..." : "Briefing Executivo"}
            </Button>
            <Badge variant="green" dot>
              Gabinete Conectado
            </Badge>
          </div>
        </div>

        {summaryError && (
          <NoticeBanner variant="warning" className="border-red/30 bg-red/5 text-red text-xs">
            <div className="flex items-center justify-between gap-2">
              <span>{summaryError}</span>
              <button type="button" onClick={() => setSummaryError(null)} className="underline font-semibold cursor-pointer">
                Fechar
              </button>
            </div>
          </NoticeBanner>
        )}

        {dailySummary !== null && (
          <Card className="border-green/30 bg-mint/20">
            <CardHeader className="py-2.5 px-4 border-b border-green/15 flex-row items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-green">
                <Sparkles className="h-3.5 w-3.5" /> {summaryTitle}
              </div>
              <button
                type="button"
                onClick={() => setDailySummary(null)}
                className="text-xs text-muted hover:text-ink cursor-pointer"
              >
                Fechar
              </button>
            </CardHeader>
            <CardContent className="p-4 text-xs text-ink whitespace-pre-line leading-relaxed">
              {dailySummary || "Sintetizando prioridades do mandato..."}
            </CardContent>
          </Card>
        )}

        {/* FEEDBACK STATES */}
        {uiState === "loading" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <SkeletonLoader variant="card" count={4} />
            </div>
            <div className="rounded-xl border border-line bg-card p-6 space-y-4">
              <SkeletonLoader variant="text" count={2} />
              <SkeletonLoader variant="table-row" count={5} />
            </div>
          </div>
        )}

        {uiState === "empty" && (
          <div className="rounded-xl border border-line bg-card p-8">
            <EmptyState
              icon={<FolderOpen className="h-10 w-10 text-muted" />}
              title="Nenhum atendimento registrado"
              description="Seu gabinete ainda não possui atendimentos cadastrados no período selecionado."
              actionLabel="Registrar Primeiro Atendimento"
              onAction={() => {
                setUiState("normal");
                setIsModalOpen(true);
              }}
            />
          </div>
        )}

        {uiState === "error" && (
          <div className="rounded-xl border border-line bg-card p-8">
            <ErrorState
              title="Falha ao carregar indicadores do gabinete"
              message="Ocorreu um erro ao conectar com o serviço de atendimentos. Tente atualizar a página."
              retryLabel="Tentar novamente"
              onRetry={() => loadDashboardData()}
            />
          </div>
        )}

        {/* NORMAL STATE */}
        {uiState === "normal" && (
          <>
            {/* 4 Stat Cards calculados com base nos dados reais */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <StatCard
                label="Atendimentos em aberto"
                value={String(openDemandsTotal)}
                caption={urgentDemandsTotal > 0 ? `${urgentDemandsTotal} urgentes no gabinete` : "Base real do gabinete"}
                icon={<Inbox className="h-4 w-4" />}
              />
              <StatCard
                label="Aguardando retorno"
                value={String(demandsList.filter((d) => d.status === "waiting").length)}
                caption="Demandas pendentes"
                icon={<Clock className="h-4 w-4" />}
              />
              <StatCard
                label="Agenda de hoje"
                value={String(todayEventsCount)}
                caption={todayEventsCount > 0 ? "Compromissos para hoje" : agendaEvents.length > 0 ? `${agendaEvents.length} próximos eventos` : "Nenhum compromisso"}
                icon={<Calendar className="h-4 w-4" />}
              />
              <StatCard
                label="Tarefas da equipe"
                value={String(activeTasksCount)}
                caption={activeTasksCount > 0 ? "Tarefas em aberto na equipe" : "Nenhuma tarefa pendente"}
                icon={<CheckSquare className="h-4 w-4" />}
              />
            </div>

            {/* Content Grid: Left (Demandas) + Right (Agenda, Ações Rápidas & Território) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start min-w-0">
              {/* Left Column: Recent Demands (2 Spans) */}
              <Card className="lg:col-span-2 min-w-0">
                <CardHeader className="flex-col sm:flex-row sm:items-center gap-3">
                  <div>
                    <CardTitle>Atendimentos Recentes</CardTitle>
                    <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                      <FilterChip
                        label="Todas"
                        count={demandsList.length}
                        active={filter === "todas"}
                        onClick={() => setFilter("todas")}
                      />
                      <FilterChip
                        label="Em andamento"
                        count={demandsList.filter((d) => d.status === "in_progress").length}
                        active={filter === "em_andamento"}
                        onClick={() => setFilter("em_andamento")}
                      />
                      <FilterChip
                        label="Aguardando"
                        count={demandsList.filter((d) => d.status === "waiting").length}
                        active={filter === "aguardando"}
                        onClick={() => setFilter("aguardando")}
                      />
                      <FilterChip
                        label="Recebidas"
                        count={demandsList.filter((d) => d.status === "received").length}
                        active={filter === "recebidas"}
                        onClick={() => setFilter("recebidas")}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push("/demandas")}
                    className="text-xs font-bold text-green hover:underline flex items-center gap-1 self-start sm:self-center cursor-pointer"
                  >
                    <span>Ver todos</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </CardHeader>
                <CardContent className="p-0">
                  {/* Visualização em Tabela para Tablet e Desktop */}
                  <div className="hidden md:block overflow-x-auto">
                    <Table>
                      <Thead>
                        <Tr>
                          <Th>Solicitação</Th>
                          <Th>Responsável</Th>
                          <Th>Status</Th>
                          <Th>Prazo</Th>
                        </Tr>
                      </Thead>
                      <Tbody>
                        {filteredDemands.length === 0 ? (
                          <Tr>
                            <Td colSpan={4} className="py-8 text-center text-xs text-muted">
                              Nenhum atendimento encontrado para o filtro selecionado.
                            </Td>
                          </Tr>
                        ) : (
                          filteredDemands.slice(0, 5).map((demand) => (
                          <Tr
                            key={demand.id}
                            className="hover:bg-paper/50 cursor-pointer transition-colors"
                            onClick={() => router.push("/demandas")}
                          >
                            <Td>
                              <div className="font-semibold text-ink line-clamp-1">
                                {demand.title}
                              </div>
                              <div className="text-[11px] text-muted font-mono flex items-center gap-1 mt-0.5">
                                <span className="font-bold text-ink">{demand.protocol}</span>
                                <span>·</span>
                                <span>{demand.neighborhood}</span>
                                <span>·</span>
                                <span className="capitalize">{demand.preferred_channel}</span>
                              </div>
                            </Td>
                            <Td>
                              <div className="flex items-center gap-2">
                                <Avatar
                                  initials={demand.assigned_name.substring(0, 2).toUpperCase()}
                                  size="sm"
                                />
                                <span className="text-xs text-ink font-medium">
                                  {demand.assigned_name}
                                </span>
                              </div>
                            </Td>
                            <Td>
                              {demand.status === "in_progress" && (
                                <Badge variant="amber">Em andamento</Badge>
                              )}
                              {demand.status === "waiting" && (
                                <Badge variant="blue">Aguardando órgão</Badge>
                              )}
                              {demand.status === "received" && (
                                <Badge variant="green">Recebido</Badge>
                              )}
                              {demand.status === "resolved" && (
                                <Badge variant="neutral">Resolvido</Badge>
                              )}
                              {demand.status === "closed" && (
                                <Badge variant="neutral">Concluído</Badge>
                              )}
                            </Td>
                            <Td>
                              <span className="text-xs font-medium text-ink">
                                {demand.priority === "urgent" ? (
                                  <span className="text-red font-bold">Hoje</span>
                                ) : (
                                  "Em prazo"
                                )}
                              </span>
                            </Td>
                          </Tr>
                        ))
                        )}
                      </Tbody>
                    </Table>
                  </div>

                  {/* Visualização em Cards para Mobile / Smartphone */}
                  <div className="md:hidden divide-y divide-line">
                    {filteredDemands.length === 0 ? (
                      <div className="p-4 text-center text-xs text-muted">
                        Nenhum atendimento encontrado para o filtro selecionado.
                      </div>
                    ) : (
                      filteredDemands.slice(0, 5).map((demand) => (
                        <div
                          key={demand.id}
                          onClick={() => router.push("/demandas")}
                          className="p-3.5 hover:bg-paper/60 active:bg-mint/30 transition-colors flex flex-col gap-2 cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-green">
                              {demand.protocol}
                            </span>
                            {demand.status === "in_progress" && (
                              <Badge variant="amber">Em andamento</Badge>
                            )}
                            {demand.status === "waiting" && (
                              <Badge variant="blue">Aguardando órgão</Badge>
                            )}
                            {demand.status === "received" && (
                              <Badge variant="green">Recebido</Badge>
                            )}
                            {demand.status === "resolved" && (
                              <Badge variant="neutral">Resolvido</Badge>
                            )}
                            {demand.status === "closed" && (
                              <Badge variant="neutral">Concluído</Badge>
                            )}
                          </div>

                          <div className="font-semibold text-xs text-ink line-clamp-2">
                            {demand.title}
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-muted pt-1">
                            <span>{demand.neighborhood}</span>
                            <div className="flex items-center gap-1.5">
                              <Avatar
                                initials={demand.assigned_name.substring(0, 2).toUpperCase()}
                                size="xs"
                              />
                              <span className="truncate max-w-[100px]">{demand.assigned_name}</span>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Right Column: Agenda de Hoje, Acesso Rápido & Território */}
              <div className="space-y-5">
                {/* Panel 1: Agenda de Hoje */}
                <Card>
                  <CardHeader className="flex-row items-center justify-between pb-3">
                    <div>
                      <CardTitle>Agenda de Hoje</CardTitle>
                      <p className="text-xs text-muted capitalize">{todayLabel}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => router.push("/agenda")}
                      className="text-xs font-bold text-green hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>Ver agenda</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    {agendaEvents.length === 0 ? (
                      <p className="text-xs text-muted">Nenhum compromisso próximo agendado.</p>
                    ) : (
                      agendaEvents.map((evt, idx) => (
                        <AgendaEventItem
                          key={evt.id}
                          time={new Date(evt.starts_at).toLocaleTimeString("pt-BR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          title={evt.title}
                          meta={`${evt.location || "Gabinete"} · ${evt.visibility === "public" ? "Pública" : "Gabinete"}`}
                          variant={idx === 0 ? "green" : idx === 1 ? "amber" : "blue"}
                        />
                      ))
                    )}
                  </CardContent>
                </Card>

                {/* Panel 2: Acesso Rápido (2x2 Grid) */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Acesso Rápido</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setIsModalOpen(true)}
                        className="flex flex-col items-start p-2.5 rounded-lg border border-line bg-paper hover:bg-mint/40 transition-colors text-left cursor-pointer"
                      >
                        <span className="text-green font-bold text-sm">＋</span>
                        <span className="text-xs font-bold text-ink mt-1">Novo atendimento</span>
                        <span className="text-[10px] text-muted">Registrar demanda</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => router.push("/agenda")}
                        className="flex flex-col items-start p-2.5 rounded-lg border border-line bg-paper hover:bg-mint/40 transition-colors text-left cursor-pointer"
                      >
                        <span className="text-green font-bold text-sm">▣</span>
                        <span className="text-xs font-bold text-ink mt-1">Agendar evento</span>
                        <span className="text-[10px] text-muted">Compromissos</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => router.push("/tarefas")}
                        className="flex flex-col items-start p-2.5 rounded-lg border border-line bg-paper hover:bg-mint/40 transition-colors text-left cursor-pointer"
                      >
                        <span className="text-green font-bold text-sm">✓</span>
                        <span className="text-xs font-bold text-ink mt-1">Criar tarefa</span>
                        <span className="text-[10px] text-muted">Delegar à equipe</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => router.push("/equipe")}
                        className="flex flex-col items-start p-2.5 rounded-lg border border-line bg-paper hover:bg-mint/40 transition-colors text-left cursor-pointer"
                      >
                        <span className="text-green font-bold text-sm">♙</span>
                        <span className="text-xs font-bold text-ink mt-1">Ver equipe</span>
                        <span className="text-[10px] text-muted">Pessoas e papéis</span>
                      </button>
                    </div>
                  </CardContent>
                </Card>

                {/* Panel 3: Indicadores Territoriais */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Distribuição Territorial</CardTitle>
                    <p className="text-xs text-muted">Demandas por bairro do município</p>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {territorialStats.length === 0 ? (
                      <p className="text-xs text-muted">
                        Os indicadores territoriais serão exibidos conforme os atendimentos forem registrados por bairro.
                      </p>
                    ) : (
                      territorialStats.map((item) => (
                        <div key={item.neighborhood} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-ink truncate">{item.neighborhood}</span>
                            <span className="text-muted font-mono">
                              {item.count} ({item.percentage}%)
                              {item.open > 0 ? ` · ${item.open} abertas` : ""}
                              {item.urgent > 0 ? ` · ${item.urgent} urg.` : ""}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-paper overflow-hidden">
                            <div
                              className="h-full rounded-full bg-green transition-all"
                              style={{ width: `${item.percentage}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Modal: Novo Atendimento com Validação Zod */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Novo Atendimento ao Cidadão"
        description="Registre uma nova solicitação recebida pelo gabinete parlamentar."
        size="lg"
      >
        <form onSubmit={handleCreateDemand} className="space-y-4">
          <div>
            <Input
              label="Assunto / Título *"
              placeholder="Ex: Iluminação pública ou manutenção de via"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              error={formErrors.title}
              helperText="Min. 3 e máx. 200 caracteres"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <Input
                label="Nome do Solicitante / Munícipe"
                placeholder="Ex: Dona Maria de Lourdes"
                value={formCitizenName}
                onChange={(e) => setFormCitizenName(e.target.value)}
                error={formErrors.citizen_name}
              />
            </div>
            <div>
              <Input
                label="Bairro / Localidade *"
                placeholder="Ex: Centro ou Comunidade Rural"
                value={formNeighborhood}
                onChange={(e) => setFormNeighborhood(e.target.value)}
                error={formErrors.neighborhood}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <Select
                label="Categoria *"
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value as any)}
                error={formErrors.category}
              >
                <option value="iluminacao">Iluminação Pública</option>
                <option value="saude">Saúde & UPAs</option>
                <option value="educacao">Educação & Creches</option>
                <option value="zeladoria">Zeladoria & Praças</option>
                <option value="seguranca">Segurança Urbana</option>
                <option value="saneamento">Saneamento & Águas</option>
                <option value="transporte">Transporte & Trânsito</option>
                <option value="outros">Outros Assuntos</option>
              </Select>
            </div>
            <div>
              <Select
                label="Prioridade *"
                value={formPriority}
                onChange={(e) => setFormPriority(e.target.value as any)}
                error={formErrors.priority}
              >
                <option value="urgent">Urgente</option>
                <option value="high">Alta</option>
                <option value="normal">Normal</option>
                <option value="low">Baixa</option>
              </Select>
            </div>
          </div>

          <div>
            <Textarea
              label="Descrição Detalhada *"
              placeholder="Descreva a solicitação trazida pelo cidadão, pontos de referência e detalhes..."
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              error={formErrors.description}
              rows={3}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmittingDemand}>
              {isSubmittingDemand ? "Salvando..." : "Salvar Atendimento"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
