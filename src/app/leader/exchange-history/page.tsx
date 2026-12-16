"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock3, History, RefreshCw, Search, UserRound } from "lucide-react";
import Background from "@/components/layout/Background";
import Sidebar from "@/components/layout/Sidebar";
import Topbar from "@/components/layout/Topbar";
import { useRole } from "@/context/RoleContext";
import { useDemoMode } from "@/context/DemoModeContext";
import { createClient } from "@/lib/supabase/client";

type EventRow = {
  event_id: string;
  service_id: string;
  service_title: string;
  service_date: string;
  service_time: string;
  event_type: string;
  actor_name: string;
  from_name: string;
  to_name: string;
  details: Record<string, unknown>;
  occurred_at: string;
};

const labels: Record<string, string> = {
  service_created: "Dienst angelegt",
  service_released: "Dienst freigegeben",
  service_taken_over: "Dienst übernommen",
  takeover_reverted: "Übernahme zurückgenommen",
  service_excused: "Dienst abgemeldet",
  service_restored: "Dienst wiederhergestellt",
  assignment_changed: "Zuweisung geändert",
  attendance_marked: "Anwesenheit eingetragen",
  attendance_reset: "Anwesenheit zurückgesetzt",
  status_changed: "Dienststatus geändert",
};

export default function ExchangeHistoryPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [rows, setRows] = useState<EventRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { hasPermission } = useRole();
  const { enabled: demoMode } = useDemoMode();
  const supabase = useMemo(() => createClient(), []);
  const canView = hasPermission("view_exchange_history");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: rpcError } = await supabase.rpc("get_service_event_history", { p_demo: demoMode });
    if (rpcError) {
      setError("Der Verlauf konnte nicht geladen werden. Prüfe, ob die Datenbankmigration 016 bereits ausgeführt wurde.");
      setRows([]);
    } else {
      setRows((data ?? []) as EventRow[]);
    }
    setLoading(false);
  }, [supabase, demoMode]);

  useEffect(() => {
    if (canView) void load();
  }, [canView, load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("de");
    if (!query) return rows;
    return rows.filter((row) =>
      [row.service_title, row.service_date, row.service_time, row.event_type,
        labels[row.event_type] ?? "", row.actor_name, row.from_name, row.to_name]
        .join(" ").toLocaleLowerCase("de").includes(query)
    );
  }, [rows, search]);

  if (!canView) {
    return <main className="relative min-h-screen"><Background /><section className="relative z-10 flex min-h-screen items-center justify-center px-6"><div className="rounded-3xl border border-white/10 bg-white/[0.05] p-8 text-center"><h1 className="text-2xl font-bold text-white">Kein Zugriff</h1><p className="mt-2 text-sm text-white/50">Dieser Verlauf ist nur für Planschreiber und Admins freigegeben.</p><Link href="/leader" className="mt-5 inline-flex text-amber-300">Zum Leiterbereich</Link></div></section></main>;
  }

  return (
    <main className="relative min-h-screen overflow-hidden">
      <Background />
      <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-32 bg-gradient-to-b from-[#050505] via-[#050505]/92 to-transparent" />
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <Topbar sidebarOpen={sidebarOpen} onMenuClick={() => setSidebarOpen(true)} />
      <section className="relative z-10 mx-auto max-w-6xl px-4 pb-16 pt-28 sm:px-6 sm:pt-36">
        <Link href="/leader" className="inline-flex items-center gap-2 text-sm text-white/45 hover:text-amber-300"><ArrowLeft size={16} />Leiterbereich</Link>
        <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.22em] text-amber-300/80">Planverwaltung</p>
            <h1 className="mt-2 flex items-center gap-3 text-3xl font-black tracking-tight text-white sm:text-5xl"><History className="text-amber-300" size={34} />Tauschverlauf</h1>
            <p className="mt-3 max-w-2xl text-base leading-7 text-white/55">Chronologische Dokumentation von Freigaben, Übernahmen und Anwesenheitseinträgen.</p>
          </div>
          <button onClick={() => void load()} disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/70 hover:bg-white/10 disabled:opacity-40"><RefreshCw size={16} />Aktualisieren</button>
        </div>
        {demoMode && <div className="mt-6 rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-4 text-sm text-amber-200">Demo-Modus aktiv – angezeigt wird ausschließlich der Demo-Verlauf.</div>}
        <div className="mt-7 rounded-3xl border border-white/10 bg-white/[0.045] p-4">
          <div className="relative"><Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/25" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Dienst, Person oder Vorgang suchen..." className="w-full rounded-2xl border border-white/10 bg-black/10 py-3 pl-11 pr-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-amber-400/25" /></div>
          <p className="mt-3 text-xs text-white/35">{filtered.length} von {rows.length} protokollierten Vorgängen</p>
        </div>
        {error && <div role="alert" className="mt-5 rounded-2xl border border-red-400/20 bg-red-400/[0.07] p-4 text-sm text-red-200">{error}</div>}
        <div className="mt-7 space-y-3">
          {loading ? <div className="rounded-3xl border border-white/10 bg-white/[0.045] p-10 text-center text-white/40">Verlauf wird geladen...</div> : filtered.map((row) => {
            const attendance = row.event_type.startsWith("attendance_");
            const status = String(row.details?.attendance_status ?? "");
            const attendanceLabel = status === "present" ? "Anwesend" : status === "excused" ? "Entschuldigt" : status === "unexcused" ? "Unentschuldigt" : "Zurückgesetzt";
            return (
              <article key={row.event_id} className="rounded-3xl border border-white/10 bg-white/[0.045] p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-white/40"><span>{new Date(row.service_date + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "long", year: "numeric" })}</span><span>·</span><span>{row.service_time}</span></div>
                    <h2 className="mt-2 text-lg font-bold text-white">{row.service_title}</h2>
                    <p className="mt-2 inline-flex items-center gap-2 text-sm font-semibold text-amber-200"><History size={15} />{labels[row.event_type] ?? row.event_type}</p>
                    <div className="mt-3 grid gap-1 text-sm text-white/55 sm:grid-cols-2">
                      <p><span className="text-white/30">Ausgeführt von:</span> {row.actor_name}</p>
                      {row.event_type === "service_taken_over" || row.event_type === "takeover_reverted" || row.event_type === "assignment_changed" ? <p><span className="text-white/30">Zuweisung:</span> {row.from_name} → {row.to_name}</p> : null}
                      {attendance ? <p><span className="text-white/30">Anwesenheit:</span> {attendanceLabel}</p> : null}
                      {attendance && row.details?.attendance_reason ? <p><span className="text-white/30">Hinweis:</span> {String(row.details.attendance_reason)}</p> : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs text-white/35"><Clock3 size={14} />{new Date(row.occurred_at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}</div>
                </div>
              </article>
            );
          })}
          {!loading && !error && filtered.length === 0 && <div className="rounded-3xl border border-white/10 bg-white/[0.045] p-12 text-center"><UserRound size={28} className="mx-auto text-white/20" /><h2 className="mt-4 text-lg font-bold text-white">Noch keine Vorgänge vorhanden</h2><p className="mt-2 text-sm text-white/40">Neue Freigaben, Übernahmen und Anwesenheitseinträge werden hier automatisch protokolliert.</p></div>}
        </div>
      </section>
    </main>
  );
}
