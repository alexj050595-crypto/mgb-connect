export type PushEventId =
  | "service_assigned"
  | "service_released"
  | "service_taken_over"
  | "service_changed"
  | "announcement_published"
  | "important_announcement"
  | "service_reminder";

export type PushEventConfig = {
  id: PushEventId;
  label: string;
  description: string;
  enabled: boolean;
  title: string;
  body: string;
  icon: string;
  badge: string;
  image: string;
  clickUrl: string;
  tag: string;
  requireInteraction: boolean;
  reminderMinutesBefore?: number;
};

export type PushConfiguration = {
  enabled: boolean;
  events: PushEventConfig[];
};

export const DEFAULT_PUSH_CONFIGURATION: PushConfiguration = {
  enabled: true,
  events: [
    { id: "service_assigned", label: "Neuer Dienst zugeteilt", description: "Wenn dir ein neuer Dienst zugeordnet wird.", enabled: true, title: "Neuer Dienst für dich", body: "{{service_title}} · {{date}} um {{time}} Uhr", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/services", tag: "service-assigned", requireInteraction: false },
    { id: "service_released", label: "Neuer freigegebener Dienst", description: "Wenn ein Dienst in der Tauschbörse zur Übernahme freigegeben wird.", enabled: true, title: "Neuer Dienst verfügbar", body: "{{service_title}} am {{date}} um {{time}} Uhr wurde freigegeben.", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/exchange", tag: "service-released", requireInteraction: false },
    { id: "service_taken_over", label: "Übernahme deines Dienstes", description: "Wenn jemand einen von dir freigegebenen Dienst übernimmt.", enabled: true, title: "Dein Dienst wurde übernommen", body: "{{person}} hat {{service_title}} am {{date}} um {{time}} Uhr übernommen.", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/services", tag: "service-taken-over", requireInteraction: false },
    { id: "service_changed", label: "Änderung an deinem Dienst", description: "Wenn Termin, Uhrzeit, Ort oder Titel deines Dienstes geändert werden.", enabled: true, title: "Dein Dienst wurde geändert", body: "{{service_title}} am {{date}} um {{time}} Uhr wurde aktualisiert.", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/services", tag: "service-changed", requireInteraction: false },
    { id: "announcement_published", label: "Neue Ankündigung", description: "Wenn eine neue Ankündigung veröffentlicht wird.", enabled: true, title: "Neue MGB-Ankündigung", body: "{{announcement_title}}", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/news", tag: "announcement", requireInteraction: false },
    { id: "important_announcement", label: "Wichtige Ankündigung", description: "Wenn eine als wichtig markierte Ankündigung veröffentlicht wird.", enabled: true, title: "Wichtige Mitteilung", body: "{{announcement_title}}", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/news", tag: "important-announcement", requireInteraction: true },
    { id: "service_reminder", label: "Erinnerung an bevorstehende Dienste", description: "Erinnerung vor dem Beginn eines dir zugeteilten Dienstes.", enabled: true, title: "Dein Dienst beginnt bald", body: "Du dienst bald: {{service_title}} am {{date}} um {{time}} Uhr.", icon: "/mgb-logo.png", badge: "/mgb-logo.png", image: "", clickUrl: "/services", tag: "service-reminder", requireInteraction: false, reminderMinutesBefore: 60 },
  ],
};

export function mergePushConfiguration(value: unknown): PushConfiguration {
  if (!value || typeof value !== "object") return DEFAULT_PUSH_CONFIGURATION;
  const candidate = value as Partial<PushConfiguration>;
  const sourceEvents = Array.isArray(candidate.events) ? candidate.events : [];
  const events = DEFAULT_PUSH_CONFIGURATION.events.map((base) => {
    const saved = sourceEvents.find((item) => item && item.id === base.id) as Partial<PushEventConfig> | undefined;
    return { ...base, ...(saved ?? {}), id: base.id };
  });
  return { enabled: candidate.enabled !== false, events };
}
