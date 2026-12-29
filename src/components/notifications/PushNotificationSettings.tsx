"use client";

import { useEffect, useMemo, useState } from "react";
import { Bell, BellOff, BellRing, Check, LoaderCircle, ShieldCheck } from "lucide-react";
import SmoothToggle from "@/components/ui/smooth-toggle";
import { useAuth } from "@/context/AuthContext";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_PUSH_CONFIGURATION, mergePushConfiguration, type PushConfiguration } from "@/lib/push-notifications";

function getApplicationServerKey(value: string): ArrayBuffer {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  return bytes.buffer as ArrayBuffer;
}

export default function PushNotificationSettings() {
  const { user } = useAuth();
  const [configuration, setConfiguration] = useState<PushConfiguration>(DEFAULT_PUSH_CONFIGURATION);
  const [preferences, setPreferences] = useState<Record<string, boolean>>({});
  const [pushEnabled, setPushEnabled] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const availableEvents = useMemo(
    () => configuration.events.filter((event) => event.enabled),
    [configuration.events]
  );

  useEffect(() => {
    let active = true;
    async function load() {
      if (!user?.id) {
        setLoading(false);
        return;
      }

      const supabase = createClient();
      const [{ data: settings }, { data: savedPreferences }] = await Promise.all([
        supabase.from("system_settings").select("value").eq("key", "push_notifications").maybeSingle(),
        supabase.from("member_notification_preferences").select("push_enabled,event_preferences").eq("user_id", user.id).maybeSingle(),
      ]);
      if (!active) return;

      if (settings?.value) setConfiguration(mergePushConfiguration(settings.value));
      setPushEnabled(Boolean(savedPreferences?.push_enabled));
      setPreferences((savedPreferences?.event_preferences as Record<string, boolean>) || {});

      if (typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator) {
        setPermission(Notification.permission);
        try {
          const registration = await navigator.serviceWorker.getRegistration("/");
          const subscription = await registration?.pushManager.getSubscription();
          if (subscription) {
            const { data: ownedSubscription } = await supabase.from("push_subscriptions")
              .select("id").eq("user_id", user.id).eq("endpoint", subscription.endpoint).maybeSingle();
            if (active) setDeviceSubscribed(Boolean(ownedSubscription));
          } else if (active) {
            setDeviceSubscribed(false);
          }
        } catch {
          if (active) setDeviceSubscribed(false);
        }
      } else {
        setPermission("unsupported");
      }
      if (active) setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, [user?.id]);

  async function savePreferences(nextPreferences = preferences, nextEnabled = pushEnabled) {
    if (!user?.id) return;
    setSaving(true);
    setError("");
    setMessage("");
    const { error: saveError } = await createClient().from("member_notification_preferences").upsert({
      user_id: user.id,
      push_enabled: nextEnabled,
      event_preferences: nextPreferences,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    setSaving(false);
    if (saveError) {
      setError("Deine Benachrichtigungsauswahl konnte nicht gespeichert werden. Prüfe, ob Migration 018 ausgeführt wurde.");
      return;
    }
    setMessage("Deine Auswahl wurde gespeichert.");
  }

  async function enableOnThisDevice() {
    if (!user?.id) return;
    setWorking(true);
    setError("");
    setMessage("");

    let publicKey = "";
    try {
      const keyResponse = await fetch("/api/push/vapid-public-key", { cache: "no-store" });
      const keyData = await keyResponse.json();
      if (keyResponse.ok && typeof keyData.publicKey === "string") {
        publicKey = keyData.publicKey;
      }
    } catch {
      // The message below explains the missing server-side configuration.
    }
    if (!publicKey) {
      setWorking(false);
      setError("Der öffentliche Push-Schlüssel konnte nicht geladen werden. Prüfe VAPID_PUBLIC_KEY in den Vercel-Umgebungsvariablen.");
      return;
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPermission("unsupported");
      setWorking(false);
      setError("Dieser Browser unterstützt Web-Push nicht. Auf iPhones funktioniert es nur mit einer zum Home-Bildschirm hinzugefügten Web-App und unterstützter iOS-Version.");
      return;
    }

    try {
      const result = Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
      setPermission(result);
      if (result !== "granted") {
        setWorking(false);
        setError(result === "denied"
          ? "Benachrichtigungen sind für MGB Connect im Browser blockiert. Ändere die Berechtigung in den Website-Einstellungen deines Browsers."
          : "Die Browser-Berechtigung wurde nicht erteilt.");
        return;
      }

      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: getApplicationServerKey(publicKey),
      });
      const serialized = subscription.toJSON();
      const keys = serialized.keys;
      if (!subscription.endpoint || !keys?.p256dh || !keys?.auth) {
        throw new Error("Der Browser hat keine vollständigen Push-Abonnementdaten bereitgestellt.");
      }

      const supabase = createClient();
      const { error: subscriptionError } = await supabase.rpc("register_push_subscription", {
        p_endpoint: subscription.endpoint,
        p_p256dh: keys.p256dh,
        p_auth: keys.auth,
        p_user_agent: navigator.userAgent,
      });
      if (subscriptionError) throw subscriptionError;

      const { error: preferenceError } = await supabase.from("member_notification_preferences").upsert({
        user_id: user.id,
        push_enabled: true,
        event_preferences: preferences,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
      if (preferenceError) throw preferenceError;

      setPushEnabled(true);
      setDeviceSubscribed(true);
      setMessage("Push-Benachrichtigungen sind auf diesem Gerät aktiviert.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Push konnte auf diesem Gerät nicht aktiviert werden.");
    } finally {
      setWorking(false);
    }
  }

  async function disableOnThisDevice() {
    if (!user?.id) return;
    setWorking(true);
    setError("");
    setMessage("");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const { error: deleteError } = await createClient().from("push_subscriptions")
          .delete().eq("user_id", user.id).eq("endpoint", subscription.endpoint);
        if (deleteError) throw deleteError;
        await subscription.unsubscribe();
      }
      setDeviceSubscribed(false);
      setMessage("Dieses Gerät wurde abgemeldet. Andere registrierte Geräte bleiben unverändert.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Dieses Gerät konnte nicht abgemeldet werden.");
    } finally {
      setWorking(false);
    }
  }

  async function toggleAccountPush(enabled: boolean) {
    setPushEnabled(enabled);
    await savePreferences(preferences, enabled);
  }

  function toggleEvent(id: string) {
    setPreferences((current) => ({ ...current, [id]: current[id] !== true }));
    setMessage("");
    setError("");
  }

  const permissionLabel = permission === "granted"
    ? "Browser-Berechtigung erteilt"
    : permission === "denied"
      ? "Im Browser blockiert"
      : permission === "unsupported"
        ? "Nicht unterstützt"
        : "Noch nicht freigegeben";

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
              {deviceSubscribed ? <BellRing size={20} /> : <Bell size={20} />}
            </div>
            <div>
              <p className="font-semibold text-white">Push auf diesem Gerät</p>
              <p className="mt-1 text-sm leading-6 text-white/50">{permissionLabel} · {deviceSubscribed ? "Gerät registriert" : "Gerät nicht registriert"}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {!deviceSubscribed ? (
              <button type="button" onClick={() => void enableOnThisDevice()} disabled={working || loading || permission === "unsupported"} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-amber-300/25 bg-amber-300/10 px-4 py-2.5 text-sm font-bold text-amber-100 transition hover:bg-amber-300/15 disabled:opacity-40">
                {working ? <LoaderCircle className="animate-spin" size={16} /> : <BellRing size={16} />}
                Benachrichtigungen aktivieren
              </button>
            ) : (
              <button type="button" onClick={() => void disableOnThisDevice()} disabled={working} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-white/75 transition hover:bg-white/[0.08] disabled:opacity-40">
                {working ? <LoaderCircle className="animate-spin" size={16} /> : <BellOff size={16} />}
                Dieses Gerät deaktivieren
              </button>
            )}
          </div>
        </div>
        <p className="mt-4 text-xs leading-5 text-white/35">Die Browser-Abfrage erscheint erst nach deinem Klick. Die Freigabe gilt für dieses Gerät und kann jederzeit in den Browser-Einstellungen widerrufen werden.</p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-semibold text-white">Push-Nachrichten für mein Konto</p>
            <p className="mt-1 text-sm text-white/45">Pausiert alle Push-Nachrichten auf allen registrierten Geräten.</p>
          </div>
          <SmoothToggle checked={pushEnabled} onChange={(value) => void toggleAccountPush(value)} label="Push-Nachrichten für mein Konto" />
        </div>
        <div className="mt-5 flex items-center gap-2 text-xs text-white/35">
          <ShieldCheck size={14} />
          <span>Du bestimmst selbst, welche Ereignisse du erhältst. Der Admin kann einzelne Ereignisarten zentral deaktivieren.</span>
        </div>
      </div>

      <div>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-semibold text-white">Meine Ereignisse</p>
            <p className="mt-1 text-sm text-white/45">Wähle individuell aus, worüber MGB Connect dich informieren soll.</p>
          </div>
          <button type="button" onClick={() => void savePreferences()} disabled={saving || loading} className="inline-flex items-center gap-2 rounded-xl border border-amber-300/20 bg-amber-300/10 px-4 py-2.5 text-sm font-semibold text-amber-100 transition hover:bg-amber-300/15 disabled:opacity-40">
            {saving ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
            Auswahl speichern
          </button>
        </div>
        {loading ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-white/45">Einstellungen werden geladen …</div>
        ) : availableEvents.length ? (
          <div className="space-y-3">
            {availableEvents.map((event) => (
              <div key={event.id} className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <div className="min-w-0">
                  <p className="font-semibold text-white">{event.label}</p>
                  <p className="mt-1 text-sm leading-6 text-white/45">{event.description}</p>
                </div>
                <SmoothToggle checked={preferences[event.id] === true} onChange={() => toggleEvent(event.id)} label={event.label} />
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-white/45">Der Administrator hat aktuell keine Push-Ereignisse freigegeben.</div>
        )}
      </div>

      {!configuration.enabled && (
        <p className="rounded-xl border border-amber-300/15 bg-amber-300/[0.06] p-3 text-sm text-amber-100/70">Die Push-Funktion ist momentan zentral durch die Administration pausiert. Deine persönlichen Einstellungen bleiben gespeichert.</p>
      )}
      {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-sm text-red-200">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.05] p-3 text-sm text-emerald-200">{message}</p>}
    </div>
  );
}
