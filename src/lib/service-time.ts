export const DEFAULT_MANAGEMENT_RETENTION_DAYS = 30;
export const MANAGEMENT_HISTORY_SETTING_KEY = "service_history";

export function getServiceStartTimestamp(dateISO: string, time: string): number {
  const cleanTime = String(time ?? "").trim().replace(/\s*Uhr$/i, "");
  const match = cleanTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  const normalizedTime = match
    ? `${match[1].padStart(2, "0")}:${match[2]}:${match[3] ?? "00"}`
    : cleanTime;
  const timestamp = new Date(`${dateISO}T${normalizedTime}`).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function isServiceUpcoming(dateISO: string, time: string, now = Date.now()): boolean {
  return getServiceStartTimestamp(dateISO, time) > now;
}

export function isServicePastWithinRetention(
  dateISO: string,
  time: string,
  retentionMinutes: number,
  now = Date.now()
): boolean {
  const timestamp = getServiceStartTimestamp(dateISO, time);
  const cutoff = now - Math.max(0, retentionMinutes) * 60_000;
  return timestamp <= now && timestamp >= cutoff;
}

export function isManagementServiceVisible(
  dateISO: string,
  time: string,
  retentionDays: number,
  now = Date.now()
): boolean {
  const timestamp = getServiceStartTimestamp(dateISO, time);
  return timestamp > now || timestamp >= now - Math.max(0, retentionDays) * 24 * 60 * 60_000;
}

export function isManagementServiceArchived(
  dateISO: string,
  time: string,
  retentionDays: number,
  now = Date.now()
): boolean {
  const timestamp = getServiceStartTimestamp(dateISO, time);
  return timestamp <= now && timestamp >= now - Math.max(0, retentionDays) * 24 * 60 * 60_000;
}
