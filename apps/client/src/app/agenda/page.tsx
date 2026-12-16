"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ClientShell } from "../../components/client-shell";
import { useOrganization } from "../../lib/tenant/context";
import { createClient } from "../../lib/supabase/client";
import { createAgendaEventAction, updateAgendaEventAction, deleteAgendaEvent } from "../../lib/actions/cabinet-management";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Badge,
  FilterChip,
  Button,
  Modal,
  Input,
  Textarea,
  Select,
} from "@gabinete360/ui";
import {
  Calendar as CalendarIcon,
  Plus,
  Clock,
  MapPin,
  ChevronLeft,
  ChevronRight,
  List,
  Grid3X3,
  CalendarRange,
  Trash2,
  Edit2,
} from "lucide-react";
import { type DemoAgendaEvent } from "../../lib/types/domain";

export default function AgendaPage() {
  const { organization, parliamentaryProfile, role } = useOrganization();
  const isLeader = role === "parliamentarian" || role === "chief_of_staff" || role === "owner" || role === "admin";
  const [events, setEvents] = useState<DemoAgendaEvent[]>([]);
  const [typeFilter, setTypeFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"month" | "week" | "list">("month");
  const [viewMonthDate, setViewMonthDate] = useState<Date>(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDate());
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingEvent, setEditingEvent] = useState<DemoAgendaEvent | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editEventType, setEditEventType] = useState("session");
  const [editVisibility, setEditVisibility] = useState<"public" | "internal" | "confidential">("public");
  const [editLocation, setEditLocation] = useState("");
  const [editEventDate, setEditEventDate] = useState("");
  const [editStartTime, setEditStartTime] = useState("09:00");
  const [editEndTime, setEditEndTime] = useState("11:30");
  const [editDescription, setEditDescription] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const todayIso = new Date().toISOString().split("T")[0] || "2026-12-15";
  const municipalityLabel =
    parliamentaryProfile?.municipality && parliamentaryProfile?.state
      ? `${parliamentaryProfile.municipality} / ${parliamentaryProfile.state}`
      : organization?.municipality
      ? `${organization.municipality}${organization.state ? ` / ${organization.state}` : ""}`
      : "Mandato Parlamentar";
  const currentMonthLabel = viewMonthDate.toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });

  // Form State
  const [title, setTitle] = useState("");
  const [eventType, setEventType] = useState("session");
  const [visibility, setVisibility] = useState<"public" | "internal" | "confidential">("public");
  const [location, setLocation] = useState("Plenário da Câmara Municipal");
  const [eventDate, setEventDate] = useState(todayIso);
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("11:30");
  const [description, setDescription] = useState("");

  const loadEvents = useCallback(async () => {
    if (!organization?.id) return;
    const supabase = createClient();
    const { data } = await supabase
      .from("agenda_events")
      .select("*")
      .eq("organization_id", organization.id)
      .order("starts_at", { ascending: true });
    if (data) setEvents(data as DemoAgendaEvent[]);
  }, [organization?.id]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const filteredEvents = events.filter((ev) => {
    if (typeFilter === "all") return true;
    return ev.event_type === typeFilter;
  });

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !organization?.id) return;
    setSaving(true);
    setFormError(null);

    try {
      const startsDate = new Date(`${eventDate}T${startTime}:00`);
      const endsDate = new Date(`${eventDate}T${endTime}:00`);
      if (endsDate.getTime() <= startsDate.getTime()) {
        setFormError("O horário de término deve ser posterior ao horário de início.");
        return;
      }
      const startsAt = startsDate.toISOString();
      const endsAt = endsDate.toISOString();
      const res = await createAgendaEventAction(organization.id, {
        title,
        description,
        event_type: eventType as any,
        visibility,
        starts_at: startsAt,
        ends_at: endsAt,
        location,
      });

      if (!res.success) {
        setFormError(res.error || "Erro ao agendar compromisso.");
        return;
      }

      setIsNewModalOpen(false);
      setTitle("");
      setDescription("");
      await loadEvents();
    } finally {
      setSaving(false);
    }
  };

  const getEventTypeBadge = (type: DemoAgendaEvent["event_type"]) => {
    switch (type) {
      case "session":
        return <Badge variant="green">Sessão Plenária</Badge>;
      case "hearing":
        return <Badge variant="blue">Audiência Pública</Badge>;
      case "visit":
        return <Badge variant="amber">Visita Comunitária</Badge>;
      case "meeting":
        return <Badge variant="neutral">Reunião de Gabinete</Badge>;
      case "event":
        return <Badge variant="red">Evento Institucional</Badge>;
      default:
        return <Badge variant="neutral">{type}</Badge>;
    }
  };

  const getEventDotColor = (type: DemoAgendaEvent["event_type"]) => {
    switch (type) {
      case "session":
        return "bg-green";
      case "hearing":
        return "bg-blue";
      case "visit":
        return "bg-gold";
      case "meeting":
        return "bg-muted";
      default:
        return "bg-red";
    }
  };

  const viewYear = viewMonthDate.getFullYear();
  const viewMonth = viewMonthDate.getMonth();
  const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayOffset = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = Array.from({ length: totalDays }, (_, i) => i + 1);
  const weekDays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  const todayDate = new Date();

  const matchesCalendarDate = (isoDate: string, targetYear: number, targetMonth: number, targetDay: number) => {
    const d = new Date(isoDate);
    return d.getFullYear() === targetYear && d.getMonth() === targetMonth && d.getDate() === targetDay;
  };

  const selectedDayEvents = filteredEvents.filter((ev) =>
    matchesCalendarDate(ev.starts_at, viewYear, viewMonth, selectedDay)
  );

  const handleDeleteEvent = async (ev: DemoAgendaEvent) => {
    if (!organization?.id || !isLeader) return;
    if (!confirm(`Remover o compromisso "${ev.title}" da agenda?`)) return;
    setActionError(null);
    setDeletingId(ev.id);
    try {
      const res = await deleteAgendaEvent(organization.id, ev.id);
      if (!res.success) {
        setActionError(res.error || "Não foi possível excluir o compromisso.");
        return;
      }
      setEvents((prev) => prev.filter((item) => item.id !== ev.id));
    } finally {
      setDeletingId(null);
    }
  };

  const openEditEvent = (ev: DemoAgendaEvent) => {
    setEditError(null);
    setEditingEvent(ev);
    setEditTitle(ev.title);
    setEditEventType(ev.event_type || "session");
    setEditVisibility((ev.visibility as "public" | "internal" | "confidential") || "public");
    setEditLocation(ev.location || "");
    setEditDescription(ev.description || "");
    const s = new Date(ev.starts_at);
    const e = ev.ends_at ? new Date(ev.ends_at) : new Date(s.getTime() + 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    setEditEventDate(`${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`);
    setEditStartTime(`${pad(s.getHours())}:${pad(s.getMinutes())}`);
    setEditEndTime(`${pad(e.getHours())}:${pad(e.getMinutes())}`);
  };

  const handleSaveEditEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEvent || !organization?.id) return;
    setEditError(null);
    const startsDate = new Date(`${editEventDate}T${editStartTime}:00`);
    const endsDate = new Date(`${editEventDate}T${editEndTime}:00`);
    if (endsDate.getTime() <= startsDate.getTime()) {
      setEditError("O horário de término deve ser posterior ao horário de início.");
      return;
    }
    setSavingEdit(true);
    try {
      const res = await updateAgendaEventAction(organization.id, editingEvent.id, {
        title: editTitle,
        description: editDescription,
        event_type: editEventType as any,
        visibility: editVisibility,
        starts_at: startsDate.toISOString(),
        ends_at: endsDate.toISOString(),
        location: editLocation,
      });
      if (!res.success) {
        setEditError(res.error || "Não foi possível atualizar o compromisso.");
        return;
      }
      setEditingEvent(null);
      await loadEvents();
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <ClientShell
      breadcrumbs={[
        { label: "Início", href: "/dashboard" },
        { label: "Agenda Parlamentar", current: true },
      ]}
      topbarActions={
        <Button variant="primary" size="sm" onClick={() => setIsNewModalOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Novo Compromisso
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="bg-mint/40 border border-green/20 rounded-lg p-3 text-xs text-green flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 shrink-0" />
            <span>
              <strong>Agenda Oficial do Mandato</strong> — Compromissos com visibilidade{" "}
              <strong>Pública</strong> aparecem automaticamente no Portal da Transparência.
            </span>
          </div>
          <div className="flex items-center gap-1 bg-card border border-line rounded-lg p-1 self-end sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setViewMode("month")}
              className={`px-2.5 py-1 text-xs rounded font-medium flex items-center gap-1 whitespace-nowrap ${
                viewMode === "month" ? "bg-green text-white" : "text-muted hover:text-ink"
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5 shrink-0" /> Mês
            </button>
            <button
              type="button"
              onClick={() => setViewMode("week")}
              className={`px-2.5 py-1 text-xs rounded font-medium flex items-center gap-1 whitespace-nowrap ${
                viewMode === "week" ? "bg-green text-white" : "text-muted hover:text-ink"
              }`}
            >
              <CalendarRange className="h-3.5 w-3.5 shrink-0" /> Semana
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`px-2.5 py-1 text-xs rounded font-medium flex items-center gap-1 whitespace-nowrap ${
                viewMode === "list" ? "bg-green text-white" : "text-muted hover:text-ink"
              }`}
            >
              <List className="h-3.5 w-3.5 shrink-0" /> Lista
            </button>
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-lg border border-red/30 bg-red/5 text-xs text-red flex items-center justify-between gap-2">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} className="underline font-semibold cursor-pointer">
              Fechar
            </button>
          </div>
        )}

        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Button
              variant="secondary"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => {
                const t = new Date();
                setViewMonthDate(new Date(t.getFullYear(), t.getMonth(), 1));
                setSelectedDay(t.getDate());
              }}
            >
              Hoje ({new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })})
            </Button>
            <div className="flex items-center border border-line rounded-lg bg-card">
              <button
                type="button"
                aria-label="Mês anterior"
                className="inline-flex h-11 w-11 lg:h-8 lg:w-8 items-center justify-center hover:bg-paper text-muted rounded-l-lg"
                onClick={() => {
                  const nextDate = new Date(viewYear, viewMonth - 1, 1);
                  setViewMonthDate(nextDate);
                  setSelectedDay(1);
                }}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-heading font-bold text-sm text-ink px-3 capitalize whitespace-nowrap">
                {currentMonthLabel}
              </span>
              <button
                type="button"
                aria-label="Próximo mês"
                className="inline-flex h-11 w-11 lg:h-8 lg:w-8 items-center justify-center hover:bg-paper text-muted rounded-r-lg"
                onClick={() => {
                  const nextDate = new Date(viewYear, viewMonth + 1, 1);
                  setViewMonthDate(nextDate);
                  setSelectedDay(1);
                }}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs w-full lg:w-auto min-w-0">
            <FilterChip label="Todos" active={typeFilter === "all"} onClick={() => setTypeFilter("all")} />
            <FilterChip label="Sessões" active={typeFilter === "session"} onClick={() => setTypeFilter("session")} />
            <FilterChip label="Visitas" active={typeFilter === "visit"} onClick={() => setTypeFilter("visit")} />
            <FilterChip label="Audiências" active={typeFilter === "hearing"} onClick={() => setTypeFilter("hearing")} />
            <FilterChip label="Reuniões" active={typeFilter === "meeting"} onClick={() => setTypeFilter("meeting")} />
          </div>
        </div>

        {viewMode === "month" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 min-w-0">
            <div className="lg:col-span-2 min-w-0">
              <Card>
                <CardHeader className="py-3 px-4 border-b border-line bg-paper/40 flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2 capitalize">
                    <CalendarIcon className="h-4 w-4 text-green" /> Calendário Mensal — {currentMonthLabel}
                  </CardTitle>
                  <span className="text-xs text-muted">Clique em um dia para ver os detalhes</span>
                </CardHeader>
                <CardContent className="p-3 sm:p-4">
                  <div className="grid grid-cols-7 gap-1 text-center font-bold text-[11px] sm:text-xs text-muted mb-2">
                    {weekDays.map((d) => (
                      <div key={d} className="py-1">
                        {d}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                    {Array.from({ length: firstDayOffset }, (_, idx) => (
                      <div key={`pad-${idx}`} className="min-h-[48px] sm:min-h-[72px] rounded-lg border border-transparent" />
                    ))}
                    {daysInMonth.map((day) => {
                      const dayEvents = filteredEvents.filter((ev) =>
                        matchesCalendarDate(ev.starts_at, viewYear, viewMonth, day)
                      );
                      const isToday =
                        viewYear === todayDate.getFullYear() &&
                        viewMonth === todayDate.getMonth() &&
                        day === todayDate.getDate();
                      const isSelected = day === selectedDay;

                      return (
                        <div
                          key={day}
                          onClick={() => setSelectedDay(day)}
                          className={`min-h-[72px] p-1.5 rounded-lg border text-left cursor-pointer transition-all flex flex-col justify-between ${
                            isSelected
                              ? "border-green ring-2 ring-green/20 bg-mint/30 shadow-xs"
                              : isToday
                              ? "border-green/40 bg-mint/10"
                              : "border-line bg-card hover:bg-paper/60"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`text-xs font-bold rounded-full h-5 w-5 grid place-items-center ${
                                isToday
                                  ? "bg-green text-white"
                                  : isSelected
                                  ? "bg-ink text-white"
                                  : "text-ink"
                              }`}
                            >
                              {day}
                            </span>
                            {dayEvents.length > 0 && (
                              <span className="text-[9px] font-bold text-green font-mono">
                                {dayEvents.length}
                              </span>
                            )}
                          </div>

                          <div className="space-y-0.5 mt-1 overflow-hidden">
                            {dayEvents.slice(0, 2).map((ev) => (
                              <div
                                key={ev.id}
                                className="text-[9px] truncate px-1 py-0.5 rounded bg-paper border border-line text-ink font-medium flex items-center gap-1"
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${getEventDotColor(
                                    ev.event_type
                                  )}`}
                                />
                                <span className="truncate">{ev.title}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="lg:col-span-1">
              <Card className="border-line sticky top-20">
                <CardHeader className="py-3 px-4 border-b border-line bg-mint/20 flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-sm font-semibold text-ink">
                      Compromissos do Dia {selectedDay}
                    </CardTitle>
                    <div className="text-xs text-muted capitalize">
                      {currentMonthLabel} · {municipalityLabel}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setIsNewModalOpen(true)}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  {selectedDayEvents.length === 0 ? (
                    <div className="text-center py-8 text-muted text-xs space-y-2">
                      <CalendarIcon className="h-8 w-8 mx-auto text-muted/50" />
                      <div>Nenhum compromisso agendado para o dia {selectedDay}.</div>
                      <Button variant="secondary" size="sm" onClick={() => setIsNewModalOpen(true)}>
                        Agendar Neste Dia
                      </Button>
                    </div>
                  ) : (
                    selectedDayEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="p-3 bg-white rounded-lg border border-line hover:border-green/40 transition-colors space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold text-muted flex items-center gap-1">
                            <Clock className="h-3 w-3 text-muted" />
                            {new Date(ev.starts_at).toLocaleTimeString("pt-BR", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          <div className="flex items-center gap-1">
                            {ev.visibility === "public" && <Badge variant="green">Pública</Badge>}
                            {getEventTypeBadge(ev.event_type)}
                          </div>
                        </div>

                        <div className="font-semibold text-ink text-sm leading-tight">{ev.title}</div>
                        {ev.description && (
                          <p className="text-muted leading-relaxed text-[11px]">{ev.description}</p>
                        )}

                        <div className="pt-2 border-t border-line text-muted flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1 min-w-0">
                            <MapPin className="h-3 w-3 text-muted shrink-0" />
                            <span className="truncate">{ev.location}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditEvent(ev)}
                              className="text-muted hover:text-green p-1 cursor-pointer"
                              title="Editar compromisso"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            {isLeader && (
                              <button
                                type="button"
                                disabled={deletingId === ev.id}
                                onClick={() => handleDeleteEvent(ev)}
                                className="text-muted hover:text-red p-1 cursor-pointer"
                                title="Remover compromisso"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {viewMode === "week" && (
          <Card>
            <CardHeader className="py-3 px-4 border-b border-line bg-paper/30">
              <CardTitle className="text-sm font-semibold capitalize">
                Visão Semanal — {currentMonthLabel}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 sm:p-4">
              <div className="grid grid-cols-1 md:grid-cols-7 gap-2 min-w-0">
                {Array.from({ length: 7 }, (_, idx) => {
                  const colDate = new Date(viewYear, viewMonth, selectedDay - 3 + idx);
                  const colYear = colDate.getFullYear();
                  const colMonth = colDate.getMonth();
                  const dayNumber = colDate.getDate();
                  const dayEvents = filteredEvents.filter((ev) =>
                    matchesCalendarDate(ev.starts_at, colYear, colMonth, dayNumber)
                  );
                  return (
                    <div
                      key={idx}
                      className="border border-line rounded-lg p-2 bg-card/50 min-h-[260px]"
                    >
                      <div className="text-center pb-2 border-b border-line mb-2">
                        <div className="text-[10px] uppercase text-muted">
                          {weekDays[colDate.getDay()]}
                        </div>
                        <div className="text-base font-bold text-ink">
                          {dayNumber}/{String(colMonth + 1).padStart(2, "0")}
                        </div>
                      </div>
                      <div className="space-y-2">
                        {dayEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="p-2 bg-card rounded border border-line text-[11px] space-y-1 shadow-xs"
                          >
                            <div className="font-bold text-ink leading-tight">{ev.title}</div>
                            <div className="text-[10px] text-muted font-mono">
                              {new Date(ev.starts_at).toLocaleTimeString("pt-BR", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </div>
                            {getEventTypeBadge(ev.event_type)}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {viewMode === "list" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredEvents.length === 0 ? (
              <div className="md:col-span-3 rounded-xl border border-line bg-white p-8 text-center text-xs text-muted">
                Nenhum compromisso cadastrado na agenda do gabinete.
              </div>
            ) : (
              filteredEvents.map((ev) => (
                <Card key={ev.id} className="border-line hover:border-green/40 transition-colors">
                  <CardHeader className="py-3 px-4 border-b border-line flex flex-row items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs text-muted">
                      <Clock className="h-3.5 w-3.5" />
                      <span>
                        {new Date(ev.starts_at).toLocaleDateString("pt-BR")} ·{" "}
                        {new Date(ev.starts_at).toLocaleTimeString("pt-BR", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    {getEventTypeBadge(ev.event_type)}
                  </CardHeader>
                  <CardContent className="p-4 space-y-3">
                    <div className="font-semibold text-ink text-sm leading-tight">{ev.title}</div>
                    {ev.description && (
                      <p className="text-xs text-muted leading-relaxed line-clamp-2">
                        {ev.description}
                      </p>
                    )}
                    <div className="pt-2 border-t border-line flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 text-muted min-w-0">
                        <MapPin className="h-3.5 w-3.5 text-muted shrink-0" />
                        <span className="truncate">{ev.location}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditEvent(ev)}
                          className="text-muted hover:text-green p-1 cursor-pointer"
                          title="Editar compromisso"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        {isLeader && (
                          <button
                            type="button"
                            disabled={deletingId === ev.id}
                            onClick={() => handleDeleteEvent(ev)}
                            className="text-muted hover:text-red p-1 cursor-pointer"
                            title="Remover compromisso"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        )}
      </div>

      {/* Modal de Novo Compromisso */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Agendar Novo Compromisso Parlamentar"
      >
        <form onSubmit={handleCreateEvent} className="space-y-4 text-xs">
          {formError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{formError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Título do Compromisso *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Reunião comunitária ou Sessão Ordinária"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Tipo de Compromisso *</label>
              <Select
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                options={[
                  { value: "session", label: "Sessão Plenária" },
                  { value: "hearing", label: "Audiência Pública" },
                  { value: "visit", label: "Visita Comunitária" },
                  { value: "meeting", label: "Reunião de Gabinete" },
                  { value: "event", label: "Evento Institucional" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Visibilidade *</label>
              <Select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as any)}
                options={[
                  { value: "public", label: "Pública (Exibir no Portal)" },
                  { value: "internal", label: "Interna do Gabinete" },
                  { value: "confidential", label: "Restrita" },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="font-semibold block mb-1">Data *</label>
              <Input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Início</label>
              <Input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Término</label>
              <Input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="font-semibold block mb-1">Local / Ponto de Encontro *</label>
            <Input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Ex.: Plenário da Câmara Municipal ou Comunidade Rural"
              required
            />
          </div>

          <div>
            <label className="font-semibold block mb-1">Pauta e Detalhes da Ação</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Objetivos do compromisso, lideranças presentes, documentos a levar..."
              rows={3}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setIsNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? "Salvando..." : "Confirmar Agendamento"}
            </Button>
          </div>
        </form>
      </Modal>
      {/* Modal de Edição de Compromisso */}
      <Modal
        isOpen={!!editingEvent}
        onClose={() => setEditingEvent(null)}
        title={`Editar Compromisso — ${editingEvent?.title ?? ""}`}
      >
        <form onSubmit={handleSaveEditEvent} className="space-y-4 text-xs">
          {editError && (
            <div className="p-2.5 rounded border border-red/30 bg-red/5 text-red">{editError}</div>
          )}
          <div>
            <label className="font-semibold block mb-1">Título do Compromisso *</label>
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Tipo *</label>
              <Select
                value={editEventType}
                onChange={(e) => setEditEventType(e.target.value)}
                options={[
                  { value: "session", label: "Sessão Plenária" },
                  { value: "hearing", label: "Audiência Pública" },
                  { value: "visit", label: "Visita Comunitária" },
                  { value: "meeting", label: "Reunião de Gabinete" },
                  { value: "event", label: "Evento Institucional" },
                ]}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Visibilidade *</label>
              <Select
                value={editVisibility}
                onChange={(e) => setEditVisibility(e.target.value as any)}
                options={[
                  { value: "public", label: "Pública (Exibir no Portal)" },
                  { value: "internal", label: "Interna do Gabinete" },
                  { value: "confidential", label: "Restrita" },
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="font-semibold block mb-1">Data *</label>
              <Input type="date" value={editEventDate} onChange={(e) => setEditEventDate(e.target.value)} required />
            </div>
            <div>
              <label className="font-semibold block mb-1">Início</label>
              <Input type="time" value={editStartTime} onChange={(e) => setEditStartTime(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Término</label>
              <Input type="time" value={editEndTime} onChange={(e) => setEditEndTime(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Local *</label>
            <Input value={editLocation} onChange={(e) => setEditLocation(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold block mb-1">Pauta e Detalhes</label>
            <Textarea rows={3} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="ghost" type="button" onClick={() => setEditingEvent(null)}>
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
