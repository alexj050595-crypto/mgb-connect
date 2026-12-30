// Deployment trigger: ensure the push-dispatch function is deployed from this branch.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

type QueueItem = {
  id: string;
  event_key: string;
  recipient_id: string;
  payload: Record<string, unknown>;
  created_at: string;
};
type EventConfig = {
  id: string;
  enabled: boolean;
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  image?: string;
  clickUrl?: string;
  tag?: string;
  requireInteraction?: boolean;
  reminderMinutesBefore?: number;
};

function berlinDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: values.year, month: values.month, day: values.day };
}
function berlinOffsetMinutes(date: Date) {
  const part = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin", timeZoneName: "shortOffset",
  }).formatToParts(date).find((item) => item.type === "timeZoneName")?.value || "GMT+0";
  const match = part.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) return 0;
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] || 0));
}
function berlinLocalTimeToUtc(dateIso: string, time: string) {
  const [year, month, day] = dateIso.split("-").map(Number);
  const [hour, minute] = time.slice(0, 5).split(":").map(Number);
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return new Date(guess.getTime() - berlinOffsetMinutes(guess) * 60_000);
}
function fillTemplate(template: string, payload: Record<string, unknown>) {
  return template.replace(/\{\{([a-z0-9_]+)\}\}/gi, (_match, key: string) => {
    const value = payload[key];
    return value === undefined || value === null ? "" : String(value);
  }).trim();
}
function safeUrl(value: string | undefined, fallback: string) {
  if (!value) return fallback;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : fallback;
  } catch { return fallback; }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const expectedSecret = Deno.env.get("PUSH_DISPATCH_SECRET");
  if (!expectedSecret || request.headers.get("x-push-dispatch-secret") !== expectedSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com";
  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    return new Response("Push server configuration is incomplete", { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  const { data: settingsRow, error: settingsError } = await supabase
    .from("system_settings").select("value").eq("key", "push_notifications").maybeSingle();
  if (settingsError) return new Response(settingsError.message, { status: 500 });

  const configuration = (settingsRow?.value || { enabled: true, events: [] }) as {
    enabled?: boolean; events?: EventConfig[];
  };
  if (configuration.enabled === false) {
    return Response.json({ processed: 0, message: "Push notifications are globally disabled." });
  }

  // Announcements with a future starts_at value are queued only once their publication time is reached.
  const dueAt = new Date();
  const dueAtIso = dueAt.toISOString();
  const { data: dueAnnouncements, error: announcementsError } = await supabase
    .from("announcements")
    .select("id,title,priority,audience,starts_at,expires_at")
    .eq("published", true)
    .not("starts_at", "is", null)
    .lte("starts_at", dueAtIso)
    .limit(500);
  if (announcementsError) return new Response(announcementsError.message, { status: 500 });

  const liveAnnouncements = (dueAnnouncements || []).filter((announcement) =>
    !announcement.expires_at || new Date(announcement.expires_at).getTime() > dueAt.getTime()
  );
  if (liveAnnouncements.length > 0) {
    const { data: activeProfiles, error: profilesError } = await supabase
      .from("profiles")
      .select("id,role")
      .eq("active", true)
      .limit(2000);
    if (profilesError) return new Response(profilesError.message, { status: 500 });

    const announcementRows: Array<{
      event_key: string;
      recipient_id: string;
      related_entity_id: string;
      payload: Record<string, string>;
      dedupe_key: string;
    }> = [];

    for (const announcement of liveAnnouncements) {
      const eventKey = ["important", "urgent"].includes(announcement.priority)
        ? "important_announcement"
        : "announcement_published";

      for (const profile of activeProfiles || []) {
        const audience = announcement.audience || "all";
        const matchesAudience = audience === "all"
          || (audience === "messdiener" && profile.role === "messdiener")
          || (audience === "leitung" && ["leiter", "om", "planschreiber", "admin"].includes(profile.role));
        if (!matchesAudience) continue;

        announcementRows.push({
          event_key: eventKey,
          recipient_id: profile.id,
          related_entity_id: announcement.id,
          payload: {
            announcement_id: announcement.id,
            announcement_title: announcement.title,
          },
          dedupe_key: (eventKey === "important_announcement" ? "important-announcement:" : "announcement:")
            + announcement.id + ":" + profile.id,
        });
      }
    }

    for (let index = 0; index < announcementRows.length; index += 500) {
      const { error: enqueueError } = await supabase.from("notification_queue")
        .upsert(announcementRows.slice(index, index + 500), {
          onConflict: "dedupe_key",
          ignoreDuplicates: true,
        });
      if (enqueueError) return new Response(enqueueError.message, { status: 500 });
    }
  }

  // Create due service reminders. The database dedupe key prevents a repeated cron run from sending them twice.
  const reminderConfig = configuration.events?.find((item) => item.id === "service_reminder");
  const reminderMinutes = Math.min(1440, Math.max(5, Number(reminderConfig?.reminderMinutesBefore || 60)));
  if (reminderConfig?.enabled !== false) {
    const now = new Date();
    const today = berlinDateParts(now);
    const tomorrow = berlinDateParts(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const todayIso = today.year + "-" + today.month + "-" + today.day;
    const tomorrowIso = tomorrow.year + "-" + tomorrow.month + "-" + tomorrow.day;
    const { data: services } = await supabase.from("services")
      .select("id,title,date_iso,time,location,assigned_to,status")
      .gte("date_iso", todayIso).lte("date_iso", tomorrowIso)
      .eq("status", "scheduled").not("assigned_to", "is", null).limit(1000);

    for (const service of services || []) {
      if (!service.assigned_to || !/^\d{2}:\d{2}/.test(service.time || "")) continue;
      const startsAt = berlinLocalTimeToUtc(service.date_iso, service.time);
      const minutesUntil = (startsAt.getTime() - now.getTime()) / 60_000;
      if (minutesUntil < reminderMinutes - 1.2 || minutesUntil > reminderMinutes + 0.2) continue;
      const date = service.date_iso.split("-").reverse().join(".");
      await supabase.from("notification_queue").insert({
        event_key: "service_reminder", recipient_id: service.assigned_to, related_entity_id: service.id,
        payload: { service_id: service.id, service_title: service.title, date, time: service.time, location: service.location },
        dedupe_key: "service-reminder:" + service.id + ":" + service.assigned_to + ":" + reminderMinutes,
      });
    }
  }

  const { data: pendingItems, error: queueError } = await supabase.from("notification_queue")
    .select("id,event_key,recipient_id,payload,created_at").eq("status", "pending")
    .order("created_at", { ascending: true }).limit(100);
  if (queueError) return new Response(queueError.message, { status: 500 });

  let sent = 0, skipped = 0, failed = 0;
  for (const item of (pendingItems || []) as QueueItem[]) {
    if (new Date(item.created_at).getTime() < Date.now() - 48 * 60 * 60 * 1000) {
      await supabase.from("notification_queue").update({
        status: "skipped",
        processed_at: new Date().toISOString(),
        last_error: "Notification expired before it could be delivered.",
      }).eq("id", item.id);
      skipped += 1;
      continue;
    }

    const eventConfig = configuration.events?.find((event) => event.id === item.event_key);
    if (!eventConfig || eventConfig.enabled === false) {
      await supabase.from("notification_queue").update({
        status: "skipped", processed_at: new Date().toISOString(),
        last_error: "Event is disabled in the administrator settings.",
      }).eq("id", item.id);
      skipped += 1; continue;
    }

    const { data: preferences } = await supabase.from("member_notification_preferences")
      .select("push_enabled,event_preferences").eq("user_id", item.recipient_id).maybeSingle();
    if (!preferences?.push_enabled || (preferences.event_preferences || {})[item.event_key] !== true) {
      await supabase.from("notification_queue").update({
        status: "skipped", processed_at: new Date().toISOString(),
        last_error: "Recipient has not enabled this push event.",
      }).eq("id", item.id);
      skipped += 1; continue;
    }

    const { data: subscriptions } = await supabase.from("push_subscriptions")
      .select("id,endpoint,p256dh,auth").eq("user_id", item.recipient_id);
    if (!subscriptions?.length) {
      await supabase.from("notification_queue").update({
        status: "skipped", processed_at: new Date().toISOString(),
        last_error: "Recipient has no registered device.",
      }).eq("id", item.id);
      skipped += 1; continue;
    }

    const payload = item.payload || {};
    const notification = {
      title: fillTemplate(eventConfig.title || "MGB Connect", payload) || "MGB Connect",
      body: fillTemplate(eventConfig.body || "", payload),
      icon: safeUrl(eventConfig.icon, "/mgb-logo.png"),
      badge: safeUrl(eventConfig.badge, "/mgb-logo.png"),
      image: eventConfig.image ? safeUrl(eventConfig.image, "") : undefined,
      tag: eventConfig.tag || item.event_key,
      requireInteraction: Boolean(eventConfig.requireInteraction),
      data: { url: safeUrl(eventConfig.clickUrl, "/") },
    };

    let delivered = 0, hadError = false;
    for (const subscription of subscriptions) {
      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        }, JSON.stringify(notification));
        delivered += 1;
      } catch (error) {
        hadError = true;
        const statusCode = Number((error as { statusCode?: number }).statusCode || 0);
        const message = error instanceof Error ? error.message : String(error);
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
        }
        await supabase.from("notification_queue").update({ attempts: 1, last_error: message }).eq("id", item.id);
      }
    }

    if (delivered > 0) {
      await supabase.from("notification_queue").update({
        status: "sent", attempts: 1, processed_at: new Date().toISOString(),
        last_error: hadError ? "At least one device delivery failed." : null,
      }).eq("id", item.id);
      sent += 1;
    } else {
      await supabase.from("notification_queue").update({
        status: "failed", attempts: 1, processed_at: new Date().toISOString(),
        last_error: "No device could be reached.",
      }).eq("id", item.id);
      failed += 1;
    }
  }
  return Response.json({ processed: (pendingItems || []).length, sent, skipped, failed });
});
