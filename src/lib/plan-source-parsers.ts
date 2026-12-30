import { readSheet } from "read-excel-file/browser";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  DEFAULT_PLAN_SERVICE_TITLE,
  DEFAULT_PLAN_SERVICE_POINTS,
  MGB_PLAN_FORMAT,
  MGB_PLAN_VERSION,
  type MgbPlanAppointment,
  type MgbPlanFile,
} from "@/lib/mgb-plan";

type PdfTextItem = { str?: string; transform?: number[] };
type ParseResult = { plan: MgbPlanFile; warnings: string[] };

const DATE_RE = /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/;
const TIME_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;
const ABBREV_RE = /^[\p{L}][\p{L}'’-]*\s+[\p{L}]{1,3}\.?$/u;
const NAME_GLOBAL_RE = /[\p{L}][\p{L}'’-]*\s+[\p{L}]{1,3}\.?/gu;

function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function cleanExcelCell(value: unknown, columnIndex: number): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    if (columnIndex === 1) {
      const day = String(value.getUTCDate()).padStart(2, "0");
      const month = String(value.getUTCMonth() + 1).padStart(2, "0");
      return day + "." + month + "." + value.getUTCFullYear();
    }
    if (columnIndex === 2) {
      const hours = String(value.getUTCHours()).padStart(2, "0");
      const minutes = String(value.getUTCMinutes()).padStart(2, "0");
      return hours + ":" + minutes;
    }
  }

  // Some spreadsheets store a time as a fractional day without a date format.
  if (columnIndex === 2 && typeof value === "number" && value >= 0 && value < 1) {
    const totalMinutes = Math.round(value * 24 * 60) % (24 * 60);
    const hours = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const minutes = String(totalMinutes % 60).padStart(2, "0");
    return hours + ":" + minutes;
  }

  return clean(value);
}
function unique(values: string[]): string[] {
  return [...new Set(values.map(clean).filter(Boolean))];
}
function toISO(value: string): string | null {
  const match = value.match(DATE_RE);
  if (!match) return null;
  const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}
function normalizeTime(value: string): string | null {
  const match = value.match(TIME_RE);
  return match ? match[1].padStart(2, "0") + ":" + match[2] : null;
}
function isWeekday(value: string): boolean {
  return /^(mo|di|mi|do|fr|sa|so)(ntag|nstag|ttwoch|nnerstag|eitag|mstag|nntag)?\.?$/i.test(value);
}
function extractInlineNotes(value: string): string[] {
  return unique(value.match(/\b[12]\.\s*Advent\b/gi) ?? []);
}
function makeAppointment(dateISO: string, time: string, notes: string[] = [], assignedNames: string[] = []): MgbPlanAppointment {
  return { title: DEFAULT_PLAN_SERVICE_TITLE, dateISO, time, notes: unique(notes), assignedNames: unique(assignedNames), points: DEFAULT_PLAN_SERVICE_POINTS };
}
function buildPlan(fileName: string, sourceFormat: "pdf" | "xlsx", appointments: MgbPlanAppointment[], warnings: string[]): ParseResult {
  if (!appointments.length) throw new Error("Es wurden keine Termine erkannt. Bitte prüfe, ob die Datei das erwartete Planlayout verwendet.");
  if (appointments.length > 500) throw new Error("Die Datei enthält mehr als 500 Termine. Bitte teile den Plan auf.");
  return {
    plan: { format: MGB_PLAN_FORMAT, schemaVersion: MGB_PLAN_VERSION, createdAt: new Date().toISOString(), sourceFileName: fileName, sourceFormat, appointments },
    warnings,
  };
}

/** Parses the known MGB spreadsheet layout: date/time in A:C, names in D:G. */
export async function parseXlsxPlan(file: File): Promise<ParseResult> {
  const rows = await readSheet(file, { worker: false });
  if (!rows.length) throw new Error("Die Excel-Datei enthält keine auslesbaren Zeilen.");
  const appointments: MgbPlanAppointment[] = [];
  let current: MgbPlanAppointment | null = null;

  for (const row of rows) {
    const cells = Array.from({ length: 7 }, (_, index) => cleanExcelCell(row[index], index));
    const dateISO = /^\s*\d{1,2}\.\d{1,2}\.\d{4}\s*$/.test(cells[1]) ? toISO(cells[1]) : null;
    const time = /^\s*(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\s*$/.test(cells[2]) ? normalizeTime(cells[2]) : null;
    const rowNotes = cells.slice(0, 3).filter((cell, index) => cell && !(index === 0 && isWeekday(cell)) && !(index === 1 && /^\s*\\d{1,2}\\.\\d{1,2}\\.\\d{4}\\s*$/.test(cell)) && !(index === 2 && /^\s*(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?\\s*$/.test(cell)));

    if (dateISO && time) {
      if (current) appointments.push(current);
      const notes = rowNotes;
      current = makeAppointment(dateISO, time, notes);
    } else if (current) {
      current.notes = unique([...current.notes, ...rowNotes]);
    }

    if (current) {
      const names = cells.slice(3, 7).flatMap((cell) => cell.split(/[\r\n;]+/).map(clean)).filter((cell) => cell && !isWeekday(cell));
      current.assignedNames = unique([...current.assignedNames, ...names]);
    }
  }
  if (current) appointments.push(current);
  return buildPlan(file.name, "xlsx", appointments, []);
}

/** Parses selectable text in a PDF using page, baseline and the four printed name columns. */
export async function parsePdfPlan(file: File): Promise<ParseResult> {
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  type PositionedItem = { x: number; text: string };
  type PositionedRow = { page: number; y: number; items: PositionedItem[] };
  type NameCandidate = { x: number; text: string };
  const rows: PositionedRow[] = [];

  // Keep the PDF's geometry. Adjacent columns must not be merged just because
  // they share a visual baseline.
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    for (const raw of content.items) {
      const item = raw as PdfTextItem;
      const text = clean(item.str);
      if (!text || !item.transform) continue;
      const x = item.transform[4] ?? 0;
      const y = item.transform[5] ?? 0;
      let row = rows.find((candidate) => candidate.page === pageNumber && Math.abs(candidate.y - y) <= 1.6);
      if (!row) {
        row = { page: pageNumber, y, items: [] };
        rows.push(row);
      }
      row.items.push({ x, text });
    }
  }

  rows.sort((a, b) => a.page - b.page || b.y - a.y);
  for (const row of rows) row.items.sort((a, b) => a.x - b.x);

  // Learn the four column start positions from actual name entries. This
  // adapts to slightly shifted text in different PDF exports.
  const allNameXs = rows.flatMap((row) =>
    row.items.filter((item) => ABBREV_RE.test(item.text)).map((item) => item.x)
  ).sort((a, b) => a - b);
  const columnAnchors: number[] = [];
  if (allNameXs.length >= 4) {
    for (let column = 0; column < 4; column++) {
      const index = Math.min(allNameXs.length - 1, Math.floor((column + 0.5) * allNameXs.length / 4));
      columnAnchors.push(allNameXs[index]);
    }
    for (let pass = 0; pass < 8; pass++) {
      const buckets = columnAnchors.map(() => [] as number[]);
      for (const x of allNameXs) {
        let nearest = 0;
        for (let i = 1; i < columnAnchors.length; i++) {
          if (Math.abs(x - columnAnchors[i]) < Math.abs(x - columnAnchors[nearest])) nearest = i;
        }
        buckets[nearest].push(x);
      }
      for (let i = 0; i < buckets.length; i++) {
        if (buckets[i].length) columnAnchors[i] = buckets[i].reduce((sum, value) => sum + value, 0) / buckets[i].length;
      }
      columnAnchors.sort((a, b) => a - b);
    }
  }

  function namesInRow(row: PositionedRow): NameCandidate[] {
    const candidates: NameCandidate[] = [];
    for (let index = 0; index < row.items.length; index++) {
      const item = row.items[index];
      const matches = [...item.text.matchAll(NAME_GLOBAL_RE)].filter((match) => ABBREV_RE.test(match[0]));
      for (const match of matches) {
        const offset = match.index ?? 0;
        candidates.push({ x: item.x + offset * 2.5, text: clean(match[0]) });
      }
      // Some PDF generators split a printed name into surname and initial
      // text items. Rejoin only close neighbours, never the next name column.
      if (matches.length === 0 && /^[\p{L}][\p{L}'’-]*$/u.test(item.text)) {
        const next = row.items[index + 1];
        if (next && /^[\p{L}]{1,3}\.?$/u.test(next.text) && next.x - item.x <= 24) {
          candidates.push({ x: item.x, text: item.text + " " + next.text });
          index++;
        }
      }
    }
    return candidates;
  }

  function columnFor(x: number): number {
    if (columnAnchors.length !== 4) return 0;
    let nearest = 0;
    for (let i = 1; i < 4; i++) {
      if (Math.abs(x - columnAnchors[i]) < Math.abs(x - columnAnchors[nearest])) nearest = i;
    }
    return nearest;
  }

  const appointments: MgbPlanAppointment[] = [];
  let current: MgbPlanAppointment | null = null;

  for (const row of rows) {
    const rowText = row.items.map((item) => item.text).join(" ");
    const dateISO = toISO(rowText);
    // Only a clock value (HH:MM) starts a service. Notes such as "11 Uhr Probe"
    // are intentionally not interpreted as service times.
    const timeItem = row.items.find((item) => TIME_RE.test(item.text));
    const time = timeItem ? normalizeTime(timeItem.text) : null;

    if (dateISO && time) {
      if (current) appointments.push(current);
      const notes = row.items
        .map((item) => item.text)
        .filter((value) =>
          !DATE_RE.test(value) &&
          !TIME_RE.test(value) &&
          !isWeekday(value) &&
          !ABBREV_RE.test(value) &&
          !/^(?:1\.|2\.)$/i.test(value) &&
          !/^advent$/i.test(value)
        );
      current = makeAppointment(dateISO, time, notes, []);
    }

    if (!current) continue;
    const candidates = namesInRow(row);
    candidates.sort((a, b) => columnFor(a.x) - columnFor(b.x) || a.x - b.x);
    current.assignedNames = unique([...current.assignedNames, ...candidates.map((candidate) => candidate.text)]);

    const inlineNotes = extractInlineNotes(rowText);
    const notes = row.items
      .map((item) => item.text)
      .filter((value) =>
        !DATE_RE.test(value) &&
        !TIME_RE.test(value) &&
        !isWeekday(value) &&
        !ABBREV_RE.test(value) &&
        !/^(?:1\.|2\.)$/i.test(value) &&
        !/^advent$/i.test(value) &&
        !inlineNotes.includes(value)
      );
    current.notes = unique([...current.notes, ...notes, ...inlineNotes]);
  }

  if (current) appointments.push(current);
  if (!appointments.length) {
    throw new Error("Im PDF wurde kein auslesbarer Termin mit Datum und Uhrzeit gefunden. Bei einem Scan ohne Textebene wird OCR benötigt; diese wird derzeit nicht unterstützt.");
  }

  const warnings = [
    "PDF-Texterkennung: " + appointments.length + " Termine und " +
    appointments.reduce((count, appointment) => count + appointment.assignedNames.length, 0) +
    " Namenseinträge erkannt. Die vier Namensspalten werden positionsbasiert getrennt ausgewertet.",
  ];
  appointments.forEach((appointment) => {
    if (appointment.assignedNames.length > 20) {
      warnings.push(appointment.dateISO + " " + appointment.time + ": Ungewöhnlich viele (" + appointment.assignedNames.length + ") Namen erkannt. Bitte diesen Gottesdienst vor dem Import besonders sorgfältig prüfen.");
    }
    if (appointment.assignedNames.length === 0) {
      warnings.push(appointment.dateISO + " " + appointment.time + ": Keine Namen erkannt. Der Termin würde als offener Dienst importiert.");
    }
  });
  return buildPlan(file.name, "pdf", appointments, warnings);
}
