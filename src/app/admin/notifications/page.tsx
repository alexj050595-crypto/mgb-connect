"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Bell, BellRing, Image as ImageIcon, Save, Shield, Smartphone } from "lucide-react";
import Background from "@/components/layout/Background";
import Sidebar from "@/components/layout/Sidebar";
import Topbar from "@/components/layout/Topbar";
import SmoothToggle from "@/components/ui/smooth-toggle";
import { useAuth } from "@/context/AuthContext";
import { useRole } from "@/context/RoleContext";
import { createClient } from "@/lib/supabase/client";
import { hasPermission } from "@/lib/permissions";
import {
  DEFAULT_PUSH_CONFIGURATION,
  mergePushConfiguration,
  type PushConfiguration,
  type PushEventConfig,
} from "@/lib/push-notifications";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold text-white/85">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs leading-5 text-white/35">{hint}</span>}
    </label>
  );
}

const inputClass = "h-11 w-full rounded-xl border border-white/10 bg-[#0b0b0b] px-3 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-amber-300/40";
const textareaClass = "min-h-24 w-full resize-y rounded-xl border border-white/10 bg-[#0b0b0b] px-3 py-3 text-sm leading-6 text-white outline-none transition placeholder:text-white/25 focus:border-amber-300/40";

export default function AdminNotificationsPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [configuration, setConfiguration] = useState<PushConfiguration>(DEFAULT_PUSH_CONFIGURATION);
  const [activeId, setActiveId] = useState(DEFAULT_PUSH_CONFIGURATION.events[0].id);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const { role } = useRole();
  const { user } = useAuth();

  const activeEvent = useMemo(
    () => configuration.events.find((event) => event.id === activeId) || configuration.events[0],
    [configuration.events, activeId]
  );

  const previewBody = activeEvent.body.replace(/\{\{([a-z0-9_]+)\}\}/gi, (_match, key: string) => {
    const examples: Record<string, string> = {
      service_title: "Messdienerdienst",
      date: "31.12.2026",
      time: "18:30",
      person: "Max Mustermann",
      announcement_title: "Neue Informationen aus der Gemeinschaft",
      location: "St. Pius Kirche",
    };
    return examples[key] ?? "Beispiel";
  });

  useEffect(() => {
    let mounted = true;
    async function load() {
      if (!user || !hasPermission(role, "manage_system")) {
        setLoading(false);
        return;
      }
      const { data, error: loadError } = await createClient()
        .from("system_settings").select("value").eq("key", "push_notifications").maybeSingle();
      if (!mounted) return;
      if (loadError) {
        setError("Push-Konfiguration konnte nicht geladen werden. Prüfe, ob Migration 018 ausgeführt wurde.");
      } else if (data?.value) {
        setConfiguration(mergePushConfiguration(data.value));
      }
      setLoading(false);
    }
    void load();
    return () => { mounted = false; };
  }, [role, user?.id]);

  function updateActive(patch: Partial<PushEventConfig>) {
    setConfiguration((current) => ({
      ...current,
      events: current.events.map((event) => event.id === activeId ? { ...event, ...patch } : event),
    }));
    setSaved(false);
  }

  function updateEventEnabled(id: string, enabled: boolean) {
    setConfiguration((current) => ({
      ...current,
      events: current.events.map((event) => event.id === id ? { ...event, enabled } : event),
    }));
    setSaved(false);
  }

  async function save() {
    if (!user?.id) return;
    setSaving(true);
    setSaved(false);
    setError("");
    const { error: saveError } = await createClient().from("system_settings").upsert({
      key: "push_notifications",
      value: configuration,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "key" });
    setSaving(false);
    if (saveError) {
      setError("Die Einstellungen konnten nicht gespeichert werden: " + saveError.message);
      return;
    }
    setSaved(true);
  }

  if (!hasPermission(role, "manage_system")) {
    return (
      <main className="relative min-h-screen overflow-hidden">
        <Background />
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <Topbar sidebarOpen={sidebarOpen} onMenuClick={() => setSidebarOpen(true)} />
        <section className="relative z-10 mx-auto max-w-4xl px-6 pt-36">
          <Link href="/admin" className="inline-flex items-center gap-2 text-white/55 hover:text-white"><ArrowLeft size={18} />Administration</Link>
          <div className="mt-8 rounded-[28px] border border-red-400/20 bg-red-400/[0.07] p-8">
            <Shield size={28} className="text-red-300" />
            <h1 className="mt-5 text-3xl font-black text-white">Kein Zugriff</h1>
            <p className="mt-3 text-white/55">Nur Administratoren können Push-Ereignisse und deren Darstellung konfigurieren.</p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="relative min-h-screen overflow-hidden">
      <Background />
      <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-32 bg-gradient-to-b from-[#050505] via-[#050505]/92 to-transparent" />
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <Topbar sidebarOpen={sidebarOpen} onMenuClick={() => setSidebarOpen(true)} />

      <section className="relative z-10 mx-auto max-w-7xl px-4 pb-20 pt-28 sm:px-6 sm:pt-36">
        <Link href="/admin/settings" className="mb-8 inline-flex items-center gap-2 text-white/55 transition hover:text-white"><ArrowLeft size={18} />Zurück zur Systemverwaltung</Link>
        <div className="mb-9 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.22em] text-amber-300/80">Administration · Push-System</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-white sm:text-5xl">Benachrichtigungen gestalten</h1>
            <p className="mt-3 max-w-3xl text-lg leading-8 text-white/55">Lege fest, welche Ereignisse Mitglieder auswählen können, wann sie ausgelöst werden und wie die einzelnen Push-Nachrichten aufgebaut sind.</p>
          </div>
          <button type="button" onClick={() => void save()} disabled={saving || loading} className="inline-flex min-h-12 items-center justify-center gap-2 self-start rounded-xl border border-amber-300/25 bg-amber-300/10 px-5 py-3 text-sm font-bold text-amber-100 transition hover:bg-amber-300/15 disabled:opacity-40 lg:self-auto">
            <Save size={17} />{saving ? "Wird gespeichert …" : saved ? "Gespeichert" : "Änderungen speichern"}
          </button>
        </div>

        {error && <div role="alert" className="mb-6 rounded-2xl border border-red-400/20 bg-red-400/[0.07] p-4 text-sm text-red-200">{error}</div>}
        {loading && <div className="mb-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/45">Konfiguration wird geladen …</div>}

        <div className="mb-7 rounded-[26px] border border-amber-300/20 bg-amber-300/[0.055] p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-300/20 bg-amber-300/10 text-amber-200"><BellRing size={20} /></div>
              <div>
                <p className="font-bold text-white">Push-System zentral steuern</p>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-white/50">Bei einer Pause bleiben die persönlichen Einstellungen der Mitglieder erhalten. Es werden dann aber keine Push-Nachrichten verschickt.</p>
              </div>
            </div>
            <SmoothToggle checked={configuration.enabled} onChange={(value) => { setConfiguration((current) => ({ ...current, enabled: value })); setSaved(false); }} label="Push-System aktiv" />
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[350px_minmax(0,1fr)]">
          <aside className="rounded-[26px] border border-white/10 bg-white/[0.035] p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div><p className="text-xs uppercase tracking-[0.18em] text-white/35">Ereigniskatalog</p><h2 className="mt-1 text-lg font-bold text-white">Verfügbare Optionen</h2></div>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-white/45">{configuration.events.filter((event) => event.enabled).length} aktiv</span>
            </div>
            <div className="space-y-2">
              {configuration.events.map((event) => (
                <div key={event.id} className={"rounded-2xl border p-3 transition " + (activeId === event.id ? "border-amber-300/30 bg-amber-300/[0.07]" : "border-white/10 bg-white/[0.02] hover:border-white/20")}>
                  <div className="flex items-start gap-3">
                    <button type="button" onClick={() => setActiveId(event.id)} className="min-w-0 flex-1 text-left">
                      <p className="font-semibold text-white">{event.label}</p>
                      <p className="mt-1 text-xs leading-5 text-white/40">{event.description}</p>
                    </button>
                    <SmoothToggle checked={event.enabled} onChange={(value) => updateEventEnabled(event.id, value)} label={event.label + " anbieten"} />
                  </div>
                  <button type="button" onClick={() => setActiveId(event.id)} className="mt-3 text-xs font-semibold text-amber-200/75 hover:text-amber-100">Ereignis bearbeiten →</button>
                </div>
              ))}
            </div>
            <div className="mt-5 rounded-2xl border border-white/10 bg-black/20 p-4 text-xs leading-5 text-white/40">
              Nur aktivierte Ereignisse erscheinen in den persönlichen Einstellungen der Mitglieder. Die tatsächlichen Auslöser werden durch die Datenbank festgelegt.
            </div>
          </aside>

          <div className="space-y-6">
            <section className="rounded-[26px] border border-white/10 bg-white/[0.035] p-5 sm:p-7">
              <div className="mb-6 flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-300/15 bg-amber-300/[0.08] text-amber-200"><Bell size={19} /></div>
                <div><p className="text-xs uppercase tracking-[0.18em] text-white/35">Ereignis konfigurieren</p><h2 className="mt-1 text-xl font-bold text-white">{activeEvent.label}</h2><p className="mt-1 text-sm leading-6 text-white/45">Passe Zweck und Inhalt dieser Benachrichtigung an.</p></div>
              </div>

              <div className="grid gap-5 md:grid-cols-2">
                <Field label="Name in den Mitglieder-Einstellungen">
                  <input className={inputClass} value={activeEvent.label} onChange={(event) => updateActive({ label: event.target.value })} maxLength={70} />
                </Field>
                <Field label="Kurzbeschreibung für Mitglieder">
                  <input className={inputClass} value={activeEvent.description} onChange={(event) => updateActive({ description: event.target.value })} maxLength={150} />
                </Field>
                <Field label="Titel des Pop-ups">
                  <input className={inputClass} value={activeEvent.title} onChange={(event) => updateActive({ title: event.target.value })} maxLength={90} />
                </Field>
                <Field label="Kennzeichnung / Tag" hint="Gleiche Tags können ähnliche Hinweise auf Geräten gruppieren oder ersetzen.">
                  <input className={inputClass} value={activeEvent.tag} onChange={(event) => updateActive({ tag: event.target.value })} maxLength={60} />
                </Field>
                <div className="md:col-span-2">
                  <Field label="Nachrichtentext" hint="Platzhalter: {{service_title}}, {{date}}, {{time}}, {{person}}, {{announcement_title}}, {{location}}.">
                    <textarea className={textareaClass} value={activeEvent.body} onChange={(event) => updateActive({ body: event.target.value })} maxLength={240} />
                  </Field>
                </div>
                <Field label="Symbol (Icon-URL)" hint="Relativer Pfad wie /mgb-logo.png oder eine HTTPS-Bildadresse.">
                  <input className={inputClass} value={activeEvent.icon} onChange={(event) => updateActive({ icon: event.target.value })} maxLength={500} placeholder="/mgb-logo.png" />
                </Field>
                <Field label="Badge (kleines Symbol)" hint="Wird nicht von jedem Betriebssystem angezeigt.">
                  <input className={inputClass} value={activeEvent.badge} onChange={(event) => updateActive({ badge: event.target.value })} maxLength={500} placeholder="/mgb-logo.png" />
                </Field>
                <Field label="Zusatzbild (optional)" hint="Einige Browser zeigen ein größeres Bild unter dem Nachrichtentext.">
                  <input className={inputClass} value={activeEvent.image} onChange={(event) => updateActive({ image: event.target.value })} maxLength={500} placeholder="https://…" />
                </Field>
                <Field label="Zielseite beim Anklicken" hint="Zum Beispiel /services, /exchange oder /news.">
                  <input className={inputClass} value={activeEvent.clickUrl} onChange={(event) => updateActive({ clickUrl: event.target.value })} maxLength={300} />
                </Field>
                {activeEvent.id === "service_reminder" && (
                  <Field label="Erinnerung vor Dienstbeginn" hint="Der Push wird ungefähr zu diesem Zeitpunkt vor dem Dienst ausgelöst.">
                    <select className={inputClass} value={activeEvent.reminderMinutesBefore ?? 60} onChange={(event) => updateActive({ reminderMinutesBefore: Number(event.target.value) })}>
                      <option value={5}>5 Minuten vorher</option>
                      <option value={15}>15 Minuten vorher</option>
                      <option value={30}>30 Minuten vorher</option>
                      <option value={60}>1 Stunde vorher</option>
                      <option value={120}>2 Stunden vorher</option>
                      <option value={1440}>24 Stunden vorher</option>
                    </select>
                  </Field>
                )}
                <div className="md:col-span-2">
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/20 p-4">
                    <div><p className="text-sm font-semibold text-white">Auf unterstützten Geräten sichtbar halten</p><p className="mt-1 text-xs leading-5 text-white/40">Fordert das Betriebssystem auf, die Meldung nicht sofort automatisch auszublenden.</p></div>
                    <SmoothToggle checked={activeEvent.requireInteraction} onChange={(value) => updateActive({ requireInteraction: value })} label="Benachrichtigung bleibt sichtbar" />
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-[26px] border border-white/10 bg-white/[0.035] p-5 sm:p-7">
              <div className="mb-5 flex items-center gap-3"><ImageIcon size={19} className="text-amber-200" /><div><h2 className="font-bold text-white">Vorschau</h2><p className="text-xs text-white/40">Ungefähre Vorschau – Browser und Betriebssystem bestimmen die endgültige Darstellung.</p></div></div>
              <div className="mx-auto max-w-xl rounded-2xl border border-white/15 bg-[#202124] p-4 shadow-2xl">
                <div className="flex items-center gap-3">
                  {activeEvent.icon ? <img src={activeEvent.icon} alt="" className="h-10 w-10 rounded-xl object-cover" /> : <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-amber-200"><Smartphone size={19} /></div>}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-white/80">MGB Connect</p><p className="text-[11px] text-white/40">Jetzt</p></div>
                    <p className="mt-1 text-sm font-bold text-white">{activeEvent.title || "Benachrichtigungstitel"}</p>
                    <p className="mt-1 text-sm leading-5 text-white/70">{previewBody || "Hier erscheint dein Nachrichtentext."}</p>
                  </div>
                </div>
                {activeEvent.image && <img src={activeEvent.image} alt="" className="mt-3 max-h-40 w-full rounded-xl object-cover" />}
              </div>
              <p className="mt-4 text-xs leading-5 text-white/35">Das Pop-up lässt sich nicht vollständig per CSS gestalten: Hintergrund, Schrift, Position und Animation werden vom Gerät gesteuert. Titel, Text, Symbol, Zusatzbild, Tag, Zielseite und einige Anzeigeoptionen können wir jedoch festlegen.</p>
            </section>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
          <p className="text-xs leading-5 text-white/35">Ereignisse werden nur versendet, wenn Push global aktiv ist, der Ereignistyp freigegeben wurde und das Mitglied ihn selbst eingeschaltet hat.</p>
          <button type="button" onClick={() => void save()} disabled={saving || loading} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-amber-300/25 bg-amber-300/10 px-5 py-3 text-sm font-bold text-amber-100 transition hover:bg-amber-300/15 disabled:opacity-40"><Save size={17} />{saving ? "Wird gespeichert …" : saved ? "Gespeichert" : "Änderungen speichern"}</button>
        </div>
      </section>
    </main>
  );
}
