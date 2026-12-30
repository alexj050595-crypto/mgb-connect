"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Archive, CalendarCheck, CalendarDays, Check, CheckCircle2, Clock3, RefreshCw, Search, Users, X } from "lucide-react";
import Background from "@/components/layout/Background";
import Sidebar from "@/components/layout/Sidebar";
import Topbar from "@/components/layout/Topbar";
import { useRole } from "@/context/RoleContext";
import { useAuth } from "@/context/AuthContext";
import { useDemoMode } from "@/context/DemoModeContext";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_MANAGEMENT_RETENTION_DAYS, getServiceStartTimestamp } from "@/lib/service-time";

type AttendanceStatus = "present" | "excused" | "unexcused" | null;
type AttendanceRow = {
  id: string;
  title: string;
  date_iso: string;
  time: string;
  status: string;
  assigned_to: string | null;
  taken_by: string | null;
  excuse_reason: string | null;
  attendance_status: AttendanceStatus;
  attendance_reason: string | null;
};
type Person = { id: string; display_name: string | null };
type ServiceGroup = { key: string; title: string; date: string; time: string; rows: AttendanceRow[] };

export default function LeaderAttendancePage() {
  const { hasPermission } = useRole();
  const { user } = useAuth();
  const { enabled: demoMode, loading: demoLoading } = useDemoMode();
  const canManage = hasPermission("manage_attendance");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<"current" | "archive">("current");
  const [managementRetentionDays, setManagementRetentionDays] = useState(DEFAULT_MANAGEMENT_RETENTION_DAYS);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    let active = true;
    void supabase.from("system_settings").select("value").eq("key", "service_history").maybeSingle().then(({ data }) => {
      if (!active || !data?.value || typeof data.value !== "object") return;
      const value = data.value as { managementRetentionDays?: number };
      if (Number.isFinite(value.managementRetentionDays)) setManagementRetentionDays(Number(value.managementRetentionDays));
    });
    return () => { active = false; };
  }, [supabase]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    if (!user || !canManage || demoLoading) return;
    setLoading(true);
    setError("");
    const table = demoMode ? "demo_services" : "services";
    const [{ data: serviceData, error: serviceError }, { data: profileData, error: profileError }] = await Promise.all([
      supabase.from(table)
        .select("id,title,date_iso,time,status,assigned_to,taken_by,excuse_reason,attendance_status,attendance_reason")
        .order("date_iso", { ascending: false })
        .limit(1000),
      supabase.from("profiles").select("id,display_name").eq("active", true),
    ]);
    if (serviceError || profileError) {
      setError(serviceError?.message ?? profileError?.message ?? "Die Daten konnten nicht geladen werden.");
      setRows([]);
      setPeople([]);
    } else {
      setRows((serviceData ?? []) as AttendanceRow[]);
      setPeople((profileData ?? []) as Person[]);
    }
    setLoading(false);
  }, [user, canManage, demoLoading, demoMode, supabase]);

  useEffect(() => { void load(); }, [load]);

  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person.display_name || "Ohne Namen"])), [people]);
    const groups = useMemo<ServiceGroup[]>(() => {
    const grouped = new Map<string, AttendanceRow[]>();
    for (const row of rows) {
      const memberId = row.taken_by ?? row.assigned_to;
      if (!memberId || getServiceStartTimestamp(row.date_iso, row.time) > now) continue;
      const key = [row.date_iso, row.time, row.title.trim().toLocaleLowerCase("de-DE")].join("|");
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    }
    return Array.from(grouped.entries()).map(([key, serviceRows]) => ({
      key,
      title: serviceRows[0].title,
      date: serviceRows[0].date_iso,
      time: serviceRows[0].time,
      rows: serviceRows.sort((a, b) => (peopleById.get(a.taken_by ?? a.assigned_to ?? "") ?? "").localeCompare(peopleById.get(b.taken_by ?? b.assigned_to ?? "") ?? "", "de")),
    })).sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  }, [rows, now, peopleById]);

  const retentionCutoff = now - managementRetentionDays * 24 * 60 * 60_000;
  const currentAttendanceCutoff = now - Math.min(30, managementRetentionDays) * 24 * 60 * 60_000;
  const currentGroups = useMemo(() => groups.filter((group) => {
    const start = getServiceStartTimestamp(group.date, group.time);
    return start <= now && start >= currentAttendanceCutoff;
  }), [groups, now, currentAttendanceCutoff]);
  const archivedGroups = useMemo(() => groups.filter((group) => {
    const start = getServiceStartTimestamp(group.date, group.time);
    return start < currentAttendanceCutoff && start >= retentionCutoff;
  }), [groups, currentAttendanceCutoff, retentionCutoff]);
  const visibleGroups = activeView === "current" ? currentGroups : archivedGroups;

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("de-DE");
    if (!q) return visibleGroups;
    return visibleGroups.filter((group) => [group.title, group.date, group.time, ...group.rows.map((row) => peopleById.get(row.taken_by ?? row.assigned_to ?? "") ?? "")].join(" ").toLocaleLowerCase("de-DE").includes(q));
  }, [visibleGroups, search, peopleById]);

  const totals = useMemo(() => {
    const all = filteredGroups.flatMap((group) => group.rows);
    return {
      services: filteredGroups.length,
      people: all.length,
      present: all.filter((row) => row.attendance_status === "present").length,
      excused: all.filter((row) => row.attendance_status === "excused").length,
      unexcused: all.filter((row) => row.attendance_status === "unexcused").length,
      open: all.filter((row) => !row.attendance_status).length,
    };
  }, [filteredGroups]);

  const mark = async (row: AttendanceRow, status: AttendanceStatus) => {
    if (!user) return;
    setSavingId(row.id);
    setError("");
    setNotice("");
    const { data, error: rpcError } = await supabase.rpc("mark_service_attendance", {
      p_service_id: row.id,
      p_attendance_status: status,
      p_reason: row.attendance_reason ?? null,
      p_demo: demoMode,
    });
    setSavingId(null);
    if (rpcError || data !== true) {
      setError(rpcError?.message ?? "Die Anwesenheit konnte nicht gespeichert werden.");
      return;
    }
    setRows((current) => current.map((item) => item.id === row.id ? { ...item, attendance_status: status } : item));
    setNotice("Anwesenheit gespeichert.");
  };

  if (!canManage) {
    return <main className="relative min-h-screen overflow-hidden"><Background /><section className="relative z-10 flex min-h-screen items-center justify-center px-6"><div className="text-center"><h1 className="text-2xl font-bold text-white">Kein Zugriff</h1><Link href="/leader" className="mt-5 inline-flex items-center gap-2 text-white/50 hover:text-amber-300"><ArrowLeft size={16} />Leiterbereich</Link></div></section></main>;
  }

  const selectedGroup = filteredGroups.find((group) => group.key === selectedKey) ?? null;

  return (
    <main className="relative min-h-screen overflow-hidden">
      <Background />
      <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-32 bg-gradient-to-b from-[#050505] via-[#050505]/92 to-transparent" />
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <Topbar sidebarOpen={sidebarOpen} onMenuClick={() => setSidebarOpen(true)} />
      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-20 pt-28 sm:px-6 sm:pt-36">
        <Link href="/leader" className="inline-flex items-center gap-2 text-sm text-white/45 transition hover:text-amber-300"><ArrowLeft size={16} />Leiterbereich</Link>

        <div className="mt-8 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-amber-300/75">Nach der Messe</p>
            <h1 className="mt-2 text-4xl font-black tracking-tight text-white sm:text-5xl">Anwesenheit</h1>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-white/50 sm:text-base">Wähle zuerst einen Dienst aus. Anschließend kannst du die Anwesenheit aller eingeteilten Messdiener gesammelt erfassen.</p>
          </div>
          <button onClick={() => void load()} disabled={loading} className="inline-flex items-center justify-center gap-2 self-start rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm font-semibold text-white/75 transition hover:border-amber-300/25 hover:bg-white/10 disabled:opacity-40 lg:self-auto"><RefreshCw size={16} className={loading ? "animate-spin" : ""} />Aktualisieren</button>
        </div>

        {demoMode && <div className="mt-6 rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-4 text-sm text-amber-200">Demo-Modus aktiv – Änderungen betreffen ausschließlich Demodaten.</div>}

        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Summary label="Dienste" value={totals.services} tone="text-white" icon={<CalendarDays size={17} />} />
          <Summary label="Eingeteilt" value={totals.people} tone="text-white" icon={<Users size={17} />} />
          <Summary label="Anwesend" value={totals.present} tone="text-emerald-300" icon={<CheckCircle2 size={17} />} />
          <Summary label="Entschuldigt" value={totals.excused} tone="text-sky-300" icon={<Check size={17} />} />
          <Summary label="Noch offen" value={totals.open} tone="text-amber-200" icon={<Clock3 size={17} />} />
        </div>

        {error && <div className="mt-6 rounded-2xl border border-red-400/20 bg-red-400/[0.07] p-4 text-sm text-red-200">{error}</div>}
        {notice && <div className="mt-6 flex items-center gap-2 rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.06] p-4 text-sm text-emerald-200"><CheckCircle2 size={16} />{notice}</div>}

        {selectedGroup ? (
          <div className="mt-8">
            <button onClick={() => { setSelectedKey(null); setNotice(""); }} className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-white/50 transition hover:text-amber-300"><ArrowLeft size={16} />Alle Dienste</button>
            <div className="overflow-hidden rounded-[28px] border border-amber-300/20 bg-[#11100e]/90 shadow-[0_20px_80px_rgba(0,0,0,0.28)]">
              <div className="border-b border-white/[0.08] bg-gradient-to-r from-amber-300/[0.10] via-white/[0.025] to-transparent p-5 sm:p-7">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-300/20 bg-amber-300/10 text-amber-200"><CalendarCheck size={23} /></div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-200/65">Dienst-Detailansicht</p>
                      <h2 className="mt-1 break-words text-2xl font-black text-white">{selectedGroup.title}</h2>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-white/55"><span className="inline-flex items-center gap-2"><CalendarDays size={15} />{formatDate(selectedGroup.date)}</span><span className="inline-flex items-center gap-2"><Clock3 size={15} />{selectedGroup.time} Uhr</span><span className="inline-flex items-center gap-2"><Users size={15} />{selectedGroup.rows.length} Messdiener</span></div>
                    </div>
                  </div>
                  <Progress rows={selectedGroup.rows} />
                </div>
              </div>
              <div className="p-4 sm:p-6">
                <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"><h3 className="text-lg font-bold text-white">Eingeteilte Messdiener</h3><p className="text-xs text-white/35">Anwesenheit direkt pro Person speichern</p></div>
                <div className="space-y-3">
                  {selectedGroup.rows.map((row, index) => {
                    const memberId = row.taken_by ?? row.assigned_to;
                    const name = memberId ? peopleById.get(memberId) ?? "Unbekannter Messdiener" : "Nicht zugewiesen";
                    return <PersonAttendance key={row.id} index={index + 1} name={name} row={row} saving={savingId === row.id} onMark={(status) => void mark(row, status)} />;
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-8">
            <div className="mb-5 flex flex-col gap-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div><h2 className="text-xl font-bold text-white">{activeView === "current" ? "Aktuelle Anwesenheit" : "Anwesenheitsarchiv"}</h2><p className="mt-1 text-sm text-white/40">{activeView === "current" ? `Termine der letzten ${Math.min(30, managementRetentionDays)} Tage – ältere Termine innerhalb der Aufbewahrungszeit findest du im Archiv.` : `Ältere Termine, maximal ${managementRetentionDays} Tage zurück.`}</p></div>
                <div className="relative w-full sm:max-w-sm">
                <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/25" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Dienst oder Messdiener suchen..." className="w-full rounded-2xl border border-white/10 bg-white/[0.045] py-3 pl-11 pr-4 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-amber-300/30 focus:bg-white/[0.065]" />
                </div>
              </div>
              <div className="flex w-full flex-wrap gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-1.5 sm:w-fit">
                <button type="button" onClick={() => { setActiveView("current"); setSelectedKey(null); setSearch(""); }} className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition sm:flex-none ${activeView === "current" ? "bg-amber-300/15 text-amber-100 shadow-sm" : "text-white/45 hover:bg-white/[0.05] hover:text-white/80"}`}><CalendarDays size={15} />Aktuell <span className="text-xs opacity-60">{currentGroups.length}</span></button>
                <button type="button" onClick={() => { setActiveView("archive"); setSelectedKey(null); setSearch(""); }} className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition sm:flex-none ${activeView === "archive" ? "bg-amber-300/15 text-amber-100 shadow-sm" : "text-white/45 hover:bg-white/[0.05] hover:text-white/80"}`}><Archive size={15} />Archiv <span className="text-xs opacity-60">{archivedGroups.length}</span></button>
              </div>
            </div>
            {loading ? <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-12 text-center text-sm text-white/40">Dienste werden geladen...</div> : (
              <div className="grid gap-3 lg:grid-cols-2">
                {filteredGroups.map((group) => <ServiceCard key={group.key} group={group} onClick={() => { setSelectedKey(group.key); setNotice(""); }} />)}
              </div>
            )}
            {!loading && filteredGroups.length === 0 && <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-12 text-center"><CalendarCheck size={30} className="mx-auto text-white/20" /><h2 className="mt-4 text-lg font-bold text-white">{activeView === "current" ? "Keine aktuellen Dienste" : "Das Archiv ist noch leer"}</h2><p className="mt-2 text-sm text-white/40">{search ? "Passe deine Suche an." : activeView === "current" ? `Termine der letzten ${Math.min(30, managementRetentionDays)} Tage erscheinen hier.` : "Keine älteren Termine innerhalb der eingestellten Aufbewahrungszeit."}</p></div>}
          </div>
        )}
        <p className="mt-8 text-xs leading-5 text-white/30">Die Anwesenheit wird getrennt vom Dienststatus gespeichert. Eine Übernahme oder Abmeldung wird dadurch nicht überschrieben.</p>
      </section>
    </main>
  );
}

function formatDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
}

function Summary({ label, value, tone, icon }: { label: string; value: number; tone: string; icon: React.ReactNode }) {
  return <div className="rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4"><div className="flex items-center justify-between gap-2 text-white/35"><p className="text-xs font-medium">{label}</p>{icon}</div><p className={`mt-2 text-2xl font-black tabular-nums ${tone}`}>{value}</p></div>;
}

function Progress({ rows }: { rows: AttendanceRow[] }) {
  const present = rows.filter((row) => row.attendance_status === "present").length;
  const excused = rows.filter((row) => row.attendance_status === "excused").length;
  const unexcused = rows.filter((row) => row.attendance_status === "unexcused").length;
  const open = rows.length - present - excused - unexcused;
  return <div className="grid grid-cols-2 gap-x-5 gap-y-2 rounded-2xl border border-white/[0.08] bg-black/20 p-3 text-xs sm:min-w-[190px]"><span className="text-emerald-300">Anwesend <b className="float-right">{present}</b></span><span className="text-sky-300">Entschuldigt <b className="float-right">{excused}</b></span><span className="text-red-300">Fehlt <b className="float-right">{unexcused}</b></span><span className="text-amber-200">Offen <b className="float-right">{open}</b></span></div>;
}

function ServiceCard({ group, onClick }: { group: ServiceGroup; onClick: () => void }) {
  const present = group.rows.filter((row) => row.attendance_status === "present").length;
  const completed = group.rows.filter((row) => row.attendance_status !== null).length;
  const percent = group.rows.length ? Math.round((completed / group.rows.length) * 100) : 0;
  return <button type="button" onClick={onClick} className="group w-full rounded-3xl border border-white/[0.09] bg-white/[0.04] p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-amber-300/25 hover:bg-white/[0.065] hover:shadow-[0_16px_50px_rgba(0,0,0,0.2)] sm:p-6">
    <div className="flex items-start gap-4">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-300/15 bg-amber-300/[0.08] text-amber-200 transition group-hover:border-amber-300/30 group-hover:bg-amber-300/[0.13]"><CalendarDays size={21} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-white/40"><span>{formatDate(group.date)}</span><span>·</span><span className="inline-flex items-center gap-1"><Clock3 size={13} />{group.time} Uhr</span></div>
        <h3 className="mt-2 break-words text-lg font-bold text-white transition group-hover:text-amber-100">{group.title}</h3>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-white/45"><span className="inline-flex items-center gap-1.5"><Users size={14} />{group.rows.length} eingeteilt</span><span className="text-emerald-300">{present} anwesend</span><span>{completed}/{group.rows.length} erfasst</span></div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.07]"><div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-300 transition-all" style={{ width: `${percent}%` }} /></div>
      </div>
      <ArrowRight size={19} className="mt-1 shrink-0 text-white/25 transition group-hover:translate-x-1 group-hover:text-amber-300" />
    </div>
  </button>;
}

function PersonAttendance({ index, name, row, saving, onMark }: { index: number; name: string; row: AttendanceRow; saving: boolean; onMark: (status: AttendanceStatus) => void }) {
  const current = row.attendance_status;
  const statusLabel = current === "present" ? "Anwesend" : current === "excused" ? "Entschuldigt" : current === "unexcused" ? "Unentschuldigt" : "Noch offen";
  const statusStyle = current === "present" ? "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200" : current === "excused" ? "border-sky-400/20 bg-sky-400/[0.08] text-sky-200" : current === "unexcused" ? "border-red-400/20 bg-red-400/[0.08] text-red-200" : "border-amber-300/15 bg-amber-300/[0.06] text-amber-100/70";
  return <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 transition hover:border-white/[0.13]">
    <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
      <div className="flex min-w-0 items-center gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-xs font-bold text-white/45">{String(index).padStart(2, "0")}</div><div className="min-w-0"><p className="truncate font-semibold text-white">{name}</p><span className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusStyle}`}>{statusLabel}</span></div></div>
      <div className="flex flex-wrap gap-2">
        <MarkButton active={current === "present"} disabled={saving} tone="green" onClick={() => onMark("present")}><Check size={14} />Anwesend</MarkButton>
        <MarkButton active={current === "excused"} disabled={saving} tone="blue" onClick={() => onMark("excused")}><Check size={14} />Entschuldigt</MarkButton>
        <MarkButton active={current === "unexcused"} disabled={saving} tone="red" onClick={() => onMark("unexcused")}><X size={14} />Fehlt</MarkButton>
        {current && <MarkButton active={false} disabled={saving} tone="neutral" onClick={() => onMark(null)}>Zurücksetzen</MarkButton>}
      </div>
    </div>
    {row.attendance_reason && <p className="mt-3 border-t border-white/[0.06] pt-3 text-xs text-white/35">Hinweis: {row.attendance_reason}</p>}
    {saving && <p className="mt-2 text-xs text-amber-200/70">Wird gespeichert...</p>}
  </div>;
}

function MarkButton({ children, active, disabled, tone, onClick }: { children: React.ReactNode; active: boolean; disabled: boolean; tone: "green" | "blue" | "red" | "neutral"; onClick: () => void }) {
  const styles = {
    green: active ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-100" : "border-emerald-400/15 bg-emerald-400/[0.04] text-emerald-200/70 hover:bg-emerald-400/10",
    blue: active ? "border-sky-400/40 bg-sky-400/15 text-sky-100" : "border-sky-400/15 bg-sky-400/[0.04] text-sky-200/70 hover:bg-sky-400/10",
    red: active ? "border-red-400/40 bg-red-400/15 text-red-100" : "border-red-400/15 bg-red-400/[0.04] text-red-200/70 hover:bg-red-400/10",
    neutral: "border-white/10 bg-white/[0.03] text-white/50 hover:bg-white/[0.07]",
  };
  return <button type="button" disabled={disabled} onClick={onClick} className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition disabled:cursor-wait disabled:opacity-40 ${styles[tone]}`}>{children}</button>;
}
