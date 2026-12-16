"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, History } from "lucide-react";
import Background from "@/components/layout/Background";
import Sidebar from "@/components/layout/Sidebar";
import Topbar from "@/components/layout/Topbar";
import ServiceListItem from "@/components/services/ServiceListItem";
import { useServices } from "@/context/ServiceContext";
import { useAuth } from "@/context/AuthContext";
import { createClient } from "@/lib/supabase/client";
import { getServiceStartTimestamp } from "@/lib/service-time";

export default function PastServicesPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hideAfterMinutes, setHideAfterMinutes] = useState(60);
  const { myServices } = useServices();
  const { user } = useAuth();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void createClient().from("member_preferences").select("service_hide_after_minutes").eq("user_id", user.id).maybeSingle().then(({ data }) => {
      if (active && data?.service_hide_after_minutes != null) setHideAfterMinutes(Number(data.service_hide_after_minutes));
    });
    return () => { active = false; };
  }, [user?.id]);

  const pastServices = useMemo(() => {
    const cutoff = now - hideAfterMinutes * 60_000;
    return [...myServices]
      .filter((service) => service.status === "completed" || getServiceStartTimestamp(service.dateISO, service.time) <= cutoff)
      .sort((a, b) => getServiceStartTimestamp(b.dateISO, b.time) - getServiceStartTimestamp(a.dateISO, a.time));
  }, [myServices, hideAfterMinutes, now]);

  return (
    <main className="relative min-h-screen overflow-hidden">
      <Background />
      <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-32 bg-gradient-to-b from-[#050505] via-[#050505]/92 to-transparent" />
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <Topbar sidebarOpen={sidebarOpen} onMenuClick={() => setSidebarOpen(true)} />
      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-10 pt-28 sm:px-6 sm:pt-36">
        <Link href="/services" className="mb-7 inline-flex items-center gap-2 text-sm text-white/50 transition hover:text-amber-200"><ArrowLeft size={16} />Zurück zu Meine Dienste</Link>
        <div className="mb-8"><p className="text-xs uppercase tracking-[0.22em] text-amber-300/80 sm:text-sm">Dienstverlauf</p><h1 className="mt-2 flex items-center gap-3 text-3xl font-black tracking-tight text-white sm:text-5xl"><History className="text-amber-300" />Meine vergangenen Dienste</h1><p className="mt-3 max-w-2xl text-base leading-7 text-white/60">Hier findest du deine bereits absolvierten und zeitlich zurückliegenden Dienste. „Abgeschlossen“ bedeutet, dass die Leitung den Dienst als erledigt markiert hat. „Zeitlich vergangen“ bedeutet, dass der Dienst begonnen hat und aus deiner aktuellen Dienstübersicht verschoben wurde.</p></div>
        {pastServices.length ? <div className="space-y-3 sm:space-y-5">{pastServices.map((service) => <ServiceListItem key={service.id} id={service.id} date={service.date} time={service.time} title={service.title} status={service.status} statusLabel={service.status === "scheduled" ? "Zeitlich vergangen" : undefined} />)}</div> : <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-8 text-center"><h2 className="text-xl font-bold text-white">Noch keine vergangenen Dienste</h2><p className="mt-2 text-sm text-white/55">Sobald die eingestellte Zeit nach Dienstbeginn erreicht ist oder ein Dienst von der Leitung abgeschlossen wurde, erscheint er hier. Zeitlich vergangene Dienste werden nicht automatisch als offiziell abgeschlossen gewertet.</p></div>}
      </section>
    </main>
  );
}
