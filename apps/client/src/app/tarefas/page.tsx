"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import {
  Card,
  Badge,
  FilterChip,
  Button,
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
  CheckSquare,
  Plus,
  Clock,
  Trash2,
  Edit2,
  Link2,
} from "lucide-react";
import {
  createTaskAction,
  updateTaskAction,
  toggleTaskStatus,
  deleteTask,
} from "../../lib/actions/cabinet-management";

type DbTaskStatus = "todo" | "in_progress" | "review" | "done";
type DbTaskPriority = "low" | "medium" | "high" | "urgent";

interface TaskRow {
  id: string;
  organization_id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  status: DbTaskStatus;
  priority: DbTaskPriority;
  due_at: string | null;
  assigned_to: string | null;
  assigned_name: string;
  demand_id: string | null;
  demand_label?: string | null;
  created_at: string;
  updated_at: string;
}

interface DemandOption {
  id: string;
  protocol: string | null;
  title: string;
}

interface MemberOption {
  membershipId: string;
  name: string;
  roleLabel: string;
}

function normalizeStatus(raw: unknown): DbTaskStatus {
  if (raw === "in_progress" || raw === "review" || raw === "done") return raw;
  if (raw === "completed") return "done";
  return "todo";
}

function normalizePriority(raw: unknown): DbTaskPriority {
  if (raw === "low" || raw === "high" || raw === "urgent") return raw;
  return "medium";
}

const STATUS_LABELS: Record<DbTaskStatus, string> = {
  todo: "A fazer",
  in_progress: "Em andamento",
  review: "Em revisão",
  done: "Concluída",
};

const STATUS_BADGE_VARIANT: Record<DbTaskStatus, "neutral" | "amber" | "blue" | "green"> = {
  todo: "neutral",
  in_progress: "amber",
  review: "blue",
  done: "green",
};

const PRIORITY_LABELS: Record<DbTaskPriority, string> = {
  low: "Baixa",
  medium: "Média",
  high: "Alta",
  urgent: "Urgente",
};

function formatDueDate(dueAt: string | null): string {
  if (!dueAt) return "Sem prazo definido";
  const parsed = new Date(dueAt);
  if (Number.isNaN(parsed.getTime())) return "Sem prazo definido";
  return `Prazo: ${parsed.toLocaleDateString("pt-BR")}`;
}

export default function TarefasPage() {
  const { organization, isLeadership: isLeader, isLoading: isOrgLoading } = useOrganization();

  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalTasks, setTotalTasks] = useState(0);
  const TASK_PAGE_SIZE = 20;
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [demands, setDemands] = useState<DemandOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const [filter, setFilter] = useState<"all" | "open" | "review" | "done">("all");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [demandId, setDemandId] = useState("");
  const [priority, setPriority] = useState<DbTaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");

  // Edit Form
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editAssignedTo, setEditAssignedTo] = useState("");
  const [editDemandId, setEditDemandId] = useState("");
  const [editPriority, setEditPriority] = useState<DbTaskPriority>("medium");
  const [editStatus, setEditStatus] = useState<DbTaskStatus>("todo");
  const [editDueDate, setEditDueDate] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadTasks = useCallback(async () => {
    if (isOrgLoading) return;
    if (!organization?.id) {
      setTasks([]);
      setMembers([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    const supabase = createClient();
    const from = (page - 1) * TASK_PAGE_SIZE;
    const to = from + TASK_PAGE_SIZE - 1;

    const [tasksRes, assignmentsRes, membershipsRes, demandsRes] = await Promise.all([
      supabase
        .from("tasks")
        .select("*", { count: "exact" })
        .eq("organization_id", organization.id)
        .order("created_at", { ascending: false })
        .range(from, to),
      supabase
        .from("task_assignments")
        .select("task_id, membership_id")
        .eq("organization_id", organization.id),
      supabase
        .from("memberships")
        .select("id, user_id, role")
        .eq("organization_id", organization.id)
        .eq("status", "active"),
      supabase
        .from("demands")
        .select("id, protocol, title")
        .eq("organization_id", organization.id)
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

    if (tasksRes.error) {
      setLoadError(tasksRes.error.message || "Falha ao carregar tarefas da equipe.");
      setLoading(false);
      return;
    }
    setTotalTasks(tasksRes.count ?? (tasksRes.data?.length ?? 0));

    const userIds = (membershipsRes.data ?? [])
      .map((m: { user_id?: string }) => m.user_id)
      .filter((id): id is string => Boolean(id));

    const profilesRes = userIds.length
      ? await supabase
          .from("profiles")
          .select("user_id, display_name, institutional_role")
          .in("user_id", userIds)
      : { data: [] };

    const profileMap = new Map(
      (profilesRes.data ?? []).map((p: { user_id: string; display_name?: string; institutional_role?: string }) => [
        p.user_id,
        p,
      ])
    );

    const memberMap = new Map<string, MemberOption>();
    const memberList: MemberOption[] = (membershipsRes.data ?? []).map(
      (m: { id: string; user_id: string; role: string }) => {
        const profile = profileMap.get(m.user_id);
        const option: MemberOption = {
          membershipId: m.id,
          name: profile?.display_name || "Membro da Equipe",
          roleLabel: profile?.institutional_role || m.role,
        };
        memberMap.set(m.id, option);
        return option;
      }
    );

    const assignmentByTask = new Map<string, string>();
    for (const a of assignmentsRes.data ?? []) {
      const row = a as { task_id: string; membership_id: string };
      if (!assignmentByTask.has(row.task_id)) {
        assignmentByTask.set(row.task_id, row.membership_id);
      }
    }

    const demandOptions: DemandOption[] = (demandsRes.data ?? []).map((d: any) => ({
      id: String(d.id),
      protocol: d.protocol || null,
      title: String(d.title || ""),
    }));
    const demandMap = new Map(demandOptions.map((d) => [d.id, d]));

    const normalizedTasks: TaskRow[] = (tasksRes.data ?? []).map((t: Record<string, any>) => {
      const membershipId = assignmentByTask.get(String(t.id)) ?? null;
      const member = membershipId ? memberMap.get(membershipId) : undefined;
      const linkedDemandId = typeof t.demand_id === "string" ? t.demand_id : null;
      const linkedDemand = linkedDemandId ? demandMap.get(linkedDemandId) : undefined;
      return {
        id: String(t.id),
        organization_id: String(t.organization_id),
        workspace_id: String(t.workspace_id || ""),
        title: String(t.title || ""),
        description: typeof t.description === "string" ? t.description : null,
        status: normalizeStatus(t.status),
        priority: normalizePriority(t.priority),
        due_at: typeof t.due_at === "string" ? t.due_at : null,
        assigned_to: membershipId,
        assigned_name: member?.name || "Equipe do Gabinete",
        demand_id: linkedDemandId,
        demand_label: linkedDemand ? `${linkedDemand.protocol || "DEM"} · ${linkedDemand.title}` : null,
        created_at: String(t.created_at || new Date().toISOString()),
        updated_at: String(t.updated_at || new Date().toISOString()),
      };
    });

    setDemands(demandOptions);
    setMembers(memberList);
    setTasks(normalizedTasks);
    setLoading(false);
  }, [organization?.id, isOrgLoading, page]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const filteredTasks = tasks.filter((t) => {
    if (filter === "all") return true;
    if (filter === "done") return t.status === "done";
    if (filter === "review") return t.status === "review";
    return t.status === "todo" || t.status === "in_progress" || t.status === "review";
  });

  const handleStatusChange = async (task: TaskRow, nextStatus: DbTaskStatus) => {
    if (!organization?.id) return;
    setActionError(null);
    setBusyTaskId(task.id);
    try {
      const res = await toggleTaskStatus(organization.id, task.id, nextStatus);
      if (!res.success || !res.data) {
        setActionError(res.error || "Não foi possível atualizar o status da tarefa.");
        return;
      }
      setTasks((prev) =>
        prev.map((item) =>
          item.id === task.id
            ? {
                ...item,
                status: normalizeStatus((res.data as Record<string, any>).status),
                updated_at: String((res.data as Record<string, any>).updated_at || new Date().toISOString()),
              }
            : item
        )
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (task: TaskRow) => {
    if (!organization?.id) return;
    if (!confirm(`Excluir permanentemente a tarefa "${task.title}"?`)) return;
    setActionError(null);
    setBusyTaskId(task.id);
    try {
      const res = await deleteTask(organization.id, task.id);
      if (!res.success) {
        setActionError(res.error || "Não foi possível remover a tarefa.");
        return;
      }
      setTasks((prev) => prev.filter((item) => item.id !== task.id));
    } finally {
      setBusyTaskId(null);
    }
  };

  const openEditTask = (t: TaskRow) => {
    setEditError(null);
    setEditingTask(t);
    setEditTitle(t.title);
    setEditDescription(t.description || "");
    setEditAssignedTo(t.assigned_to || "");
    setEditDemandId(t.demand_id || "");
    setEditPriority(t.priority);
    setEditStatus(t.status);
    setEditDueDate(t.due_at ? String(t.due_at).slice(0, 10) : "");
  };

  const handleSaveEditTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask || !organization?.id) return;
    if (!editTitle.trim() || editTitle.trim().length < 3) {
      setEditError("Título deve ter pelo menos 3 caracteres.");
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await updateTaskAction(organization.id, editingTask.id, {
        title: editTitle.trim(),
        description: editDescription.trim() || null,
        priority: editPriority,
        status: editStatus,
        due_at: editDueDate || null,
        demand_id: editDemandId || null,
        assigned_membership_id: editAssignedTo || null,
      });
      if (!res.success) {
        setEditError(res.error || "Não foi possível salvar a tarefa.");
        return;
      }
      setEditingTask(null);
      await loadTasks();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim() || title.trim().length < 3) {
      setFormError("Informe um título com pelo menos 3 caracteres.");
      return;
    }
    if (!organization?.id) {
      setFormError("Mandato ativo não identificado.");
      return;
    }

    setIsCreating(true);
    try {
      const dueIso = dueDate ? new Date(`${dueDate}T18:00:00`).toISOString() : null;
      const res = await createTaskAction(organization.id, {
        title: title.trim(),
        description: description.trim() || "Tarefa interna do gabinete parlamentar.",
        priority,
        due_at: dueIso,
        assigneeMembershipId: assignedTo || null,
        demandId: demandId || null,
      });

      if (!res.success || !res.data) {
        setFormError(res.error || "Não foi possível criar a tarefa.");
        return;
      }

      const created = res.data as Record<string, any>;
      const assignedMember = members.find((m) => m.membershipId === assignedTo);
      const linkedDemand = demands.find((d) => d.id === demandId);
      const newTask: TaskRow = {
        id: String(created.id),
        organization_id: String(created.organization_id),
        workspace_id: String(created.workspace_id || ""),
        title: String(created.title),
        description: typeof created.description === "string" ? created.description : null,
        status: normalizeStatus(created.status),
        priority: normalizePriority(created.priority),
        due_at: typeof created.due_at === "string" ? created.due_at : null,
        assigned_to: assignedTo || null,
        assigned_name: assignedMember?.name || "Equipe do Gabinete",
        demand_id: demandId || null,
        demand_label: linkedDemand ? `${linkedDemand.protocol || "DEM"} · ${linkedDemand.title}` : null,
        created_at: String(created.created_at || new Date().toISOString()),
        updated_at: String(created.updated_at || new Date().toISOString()),
      };

      setTasks((prev) => [newTask, ...prev]);
      setIsNewModalOpen(false);
      setTitle("");
      setDescription("");
      setAssignedTo("");
      setDemandId("");
      setPriority("medium");
      setDueDate("");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Tarefas da Equipe", current: true },
      ]}
      topbarActions={
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Nova Tarefa
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckSquare className="h-4 w-4" />
            <span>
              <strong>Tarefas e Fluxos Internos do Gabinete</strong> — Distribuição de responsabilidades, prazos de ofícios e acompanhamento de providências.
            </span>
          </div>

        </div>

        {actionError && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="font-semibold underline ml-2 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Filtros */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <FilterChip label={`Todas (${tasks.length})`} active={filter === "all"} onClick={() => setFilter("all")} />
          <FilterChip
            label={`Em aberto (${tasks.filter((t) => t.status !== "done").length})`}
            active={filter === "open"}
            onClick={() => setFilter("open")}
          />
          <FilterChip
            label={`Em revisão (${tasks.filter((t) => t.status === "review").length})`}
            active={filter === "review"}
            onClick={() => setFilter("review")}
          />
          <FilterChip
            label={`Concluídas (${tasks.filter((t) => t.status === "done").length})`}
            active={filter === "done"}
            onClick={() => setFilter("done")}
          />
        </div>

        {/* Lista de Tarefas */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SkeletonLoader variant="card" />
            <SkeletonLoader variant="card" />
          </div>
        ) : loadError ? (
          <ErrorState
            title="Erro ao carregar tarefas do gabinete"
            message={loadError}
            retryLabel="Tentar novamente"
            onRetry={loadTasks}
          />
        ) : filteredTasks.length === 0 ? (
          <EmptyState
            title="Nenhuma tarefa nesta visão"
            description="Crie uma tarefa ou ajuste o filtro para acompanhar a distribuição da equipe."
            actionLabel="Nova Tarefa"
            onAction={() => setIsNewModalOpen(true)}
          />
        ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredTasks.map((t) => (
              <Card key={t.id} className="border-line p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={t.status === "done"}
                      disabled={busyTaskId === t.id}
                      onChange={() =>
                        handleStatusChange(t, t.status === "done" ? "todo" : "done")
                      }
                      className="mt-1 h-4 w-4 text-green rounded border-line focus:ring-green cursor-pointer"
                    />
                    <div>
                      <div
                        className={`text-sm font-semibold text-ink leading-tight ${
                          t.status === "done" ? "line-through text-muted" : ""
                        }`}
                      >
                        {t.title}
                      </div>
                      {t.description && (
                        <div className="text-xs text-muted mt-1">{t.description}</div>
                      )}
                      {t.demand_label && (
                        <div className="text-[11px] text-green mt-1 flex items-center gap-1 font-medium">
                          <Link2 className="h-3 w-3 shrink-0" />
                          <span className="truncate">{t.demand_label}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge variant={STATUS_BADGE_VARIANT[t.status]}>
                      {STATUS_LABELS[t.status]}
                    </Badge>
                    <Badge variant={t.priority === "urgent" ? "red" : t.priority === "high" ? "amber" : "neutral"}>
                      {PRIORITY_LABELS[t.priority]}
                    </Badge>
                  </div>
                </div>

                <div className="pt-2 border-t border-line flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <Avatar name={t.assigned_name} size="xs" />
                    <span className="text-[11px] text-ink font-medium">{t.assigned_name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-[11px] text-muted flex items-center gap-1">
                      <Clock className="h-3 w-3" /> {formatDueDate(t.due_at)}
                    </div>
                    <select
                      aria-label={`Alterar status da tarefa ${t.title}`}
                      value={t.status}
                      disabled={busyTaskId === t.id}
                      onChange={(e) => handleStatusChange(t, e.target.value as DbTaskStatus)}
                      className="appearance-none text-[11px] border border-line rounded px-2 py-1 bg-paper text-ink cursor-pointer"
                    >
                      <option value="todo">A fazer</option>
                      <option value="in_progress">Em andamento</option>
                      <option value="review">Em revisão</option>
                      <option value="done">Concluída</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyTaskId === t.id}
                      onClick={() => openEditTask(t)}
                      title="Editar tarefa"
                      className="text-muted hover:text-green p-1 cursor-pointer"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    {isLeader && (
                      <button
                        type="button"
                        disabled={busyTaskId === t.id}
                        onClick={() => handleDeleteTask(t)}
                        title="Excluir tarefa"
                        className="text-muted hover:text-red-700 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
          {totalTasks > TASK_PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted">
              <span>
                Página {page} de {Math.max(1, Math.ceil(totalTasks / TASK_PAGE_SIZE))} ({totalTasks} tarefas)
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  Anterior
                </Button>
                <Button variant="outline" size="sm" disabled={page >= Math.ceil(totalTasks / TASK_PAGE_SIZE)} onClick={() => setPage((p) => p + 1)}>
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </>
        )}
      </div>

      {/* Modal Nova Tarefa */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => {
          setIsNewModalOpen(false);
          setFormError(null);
        }}
        title="Criar Nova Tarefa para a Equipe"
      >
        <form onSubmit={handleCreateTask} className="space-y-4 text-xs">
          {formError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{formError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Título da Tarefa *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Elaborar ofício de indicação ao Executivo"
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Descrição / Orientações</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detalhes operacionais, órgãos envolvidos ou referências..."
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-semibold block mb-1">Responsável</label>
              <Select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                options={[
                  { value: "", label: "Equipe do Gabinete" },
                  ...members.map((m) => ({
                    value: m.membershipId,
                    label: `${m.name} (${m.roleLabel})`,
                  })),
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prioridade</label>
              <Select
                value={priority}
                onChange={(e) => setPriority(e.target.value as DbTaskPriority)}
                options={[
                  { value: "low", label: "Baixa" },
                  { value: "medium", label: "Média" },
                  { value: "high", label: "Alta" },
                  { value: "urgent", label: "Urgente" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prazo</label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Vincular a Atendimento (opcional)</label>
            <Select
              value={demandId}
              onChange={(e) => setDemandId(e.target.value)}
              options={[
                { value: "", label: "Sem vínculo com demanda" },
                ...demands.map((d) => ({
                  value: d.id,
                  label: `${d.protocol || "DEM"} — ${d.title.slice(0, 60)}`,
                })),
              ]}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsNewModalOpen(false)} disabled={isCreating}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={isCreating}>
              {isCreating ? "Salvando..." : "Criar Tarefa"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Editar Tarefa */}
      <Modal
        isOpen={!!editingTask}
        onClose={() => setEditingTask(null)}
        title={`Editar Tarefa — ${editingTask?.title ?? ""}`}
      >
        <form onSubmit={handleSaveEditTask} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-red-700">{editError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Título da Tarefa *</label>
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold block mb-1">Descrição / Orientações</label>
            <Textarea rows={2} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Responsável</label>
              <Select
                value={editAssignedTo}
                onChange={(e) => setEditAssignedTo(e.target.value)}
                options={[
                  { value: "", label: "Equipe do Gabinete" },
                  ...members.map((m) => ({
                    value: m.membershipId,
                    label: `${m.name} (${m.roleLabel})`,
                  })),
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Status</label>
              <Select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as DbTaskStatus)}
                options={[
                  { value: "todo", label: "A fazer" },
                  { value: "in_progress", label: "Em andamento" },
                  { value: "review", label: "Em revisão" },
                  { value: "done", label: "Concluída" },
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Prioridade</label>
              <Select
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as DbTaskPriority)}
                options={[
                  { value: "low", label: "Baixa" },
                  { value: "medium", label: "Média" },
                  { value: "high", label: "Alta" },
                  { value: "urgent", label: "Urgente" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Prazo</label>
              <Input type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Vincular a Atendimento (opcional)</label>
            <Select
              value={editDemandId}
              onChange={(e) => setEditDemandId(e.target.value)}
              options={[
                { value: "", label: "Sem vínculo com demanda" },
                ...demands.map((d) => ({
                  value: d.id,
                  label: `${d.protocol || "DEM"} — ${d.title.slice(0, 60)}`,
                })),
              ]}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingTask(null)} disabled={savingEdit}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={savingEdit}>
              {savingEdit ? "Salvando..." : "Salvar Alterações"}
            </Button>
          </div>
        </form>
      </Modal>
    </ClientShell>
  );
}
