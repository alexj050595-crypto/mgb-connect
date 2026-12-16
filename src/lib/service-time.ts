export function getServiceStartTimestamp(dateISO: string, time: string): number {
  const timestamp = new Date(`${dateISO}T${time}:00`).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}
