import type { BomLine } from "./types";
import { csvSafe } from "./format";
import * as XLSX from "xlsx";

type HeaderField =
  | "partNumber"
  | "description"
  | "manufacturer"
  | "machineSystem"
  | "qtyPerMachine"
  | "machinesInService"
  | "unitCost"
  | "leadTimeDays"
  | "oemSuggested"
  | "category"
  | "skip";

const NUMERIC_FIELDS = new Set<HeaderField>([
  "qtyPerMachine",
  "machinesInService",
  "unitCost",
  "leadTimeDays",
  "oemSuggested",
]);

// Keys must be the output of normHeader (lowercase, `/` and `_` become spaces).
const HEADER_MAP: Record<string, HeaderField> = {
  "part number": "partNumber",
  partnumber: "partNumber",
  part_number: "partNumber",
  "part no": "partNumber",
  "part no.": "partNumber",
  "part #": "partNumber",
  "p n": "partNumber", // P/N — normHeader turns "/" into a space
  "p no": "partNumber",
  pn: "partNumber",
  material: "partNumber",
  "material number": "partNumber",
  description: "description",
  desc: "description",
  name: "description",
  "part description": "description",
  "description of article": "description",
  manufacturer: "manufacturer",
  mfr: "manufacturer",
  vendor: "manufacturer",
  supplier: "manufacturer",
  oem: "manufacturer",
  brand: "manufacturer",
  "make model": "manufacturer",
  "machine system": "machineSystem",
  machine: "machineSystem",
  system: "machineSystem",
  equipment: "machineSystem",
  asset: "machineSystem",
  "asset class": "machineSystem",
  "qty per machine": "qtyPerMachine",
  "qty machine": "qtyPerMachine",
  "bom qty": "qtyPerMachine",
  qty: "qtyPerMachine",
  quantity: "qtyPerMachine",
  "machines in service": "machinesInService",
  "fleet size": "machinesInService",
  "in service": "machinesInService",
  machines: "machinesInService",
  fleet: "machinesInService",
  "unit cost": "unitCost",
  cost: "unitCost",
  price: "unitCost",
  "unit price": "unitCost",
  each: "unitCost",
  "unit cost usd": "unitCost",
  "lead time (days)": "leadTimeDays",
  "lead time days": "leadTimeDays",
  "lead time": "leadTimeDays",
  leadtime: "leadTimeDays",
  lt: "leadTimeDays",
  "lt days": "leadTimeDays",
  "oem suggested": "oemSuggested",
  "oem qty": "oemSuggested",
  "oem suggested qty": "oemSuggested",
  "recommended qty": "oemSuggested",
  "suggested qty": "oemSuggested",
  "spare qty": "oemSuggested",
  category: "category",
  type: "category",
  commodity: "category",
};

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ").trim();
}

function toNumber(v: unknown, fallback: number): number {
  if (v == null) return fallback;
  const raw = String(v).trim();
  if (!raw) return fallback;

  // Accounting negatives, e.g. "(500)" → -500.
  const parens = /^\(.*\)$/.test(raw);
  let s = parens ? raw.slice(1, -1) : raw;

  s = s.replace(/[$€£¥]/g, "").trim();
  if (!s) return fallback;

  // Mixed separators: "1,234.56" (US) → strip commas; "1.234,56" (EU) → treat the
  // comma as the decimal and strip dot-grouping instead.
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(/,/g, ".");
  else s = s.replace(/,/g, "");

  if (s.endsWith("%")) s = s.slice(0, -1);
  if (!s || !/^[+-]?(\d+(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i.test(s)) return fallback;

  const n = parens ? -Number(s) : Number(s);
  return Number.isFinite(n) ? n : fallback;
}

const JUNK_PN = /^(grand\s+total|total|subtotal|n\/?a|tbd|none|pending|-\s*$)+$/i;

function mapRow(row: Record<string, unknown>, fleetFallback: number): BomLine | null {
  const mapped: Partial<BomLine> = {};
  // First mapped column wins; later aliases (Item, Material, …) never overwrite
  // an earlier value.
  for (const [rawKey, value] of Object.entries(row)) {
    const field = HEADER_MAP[normHeader(rawKey)];
    if (!field || field === "skip" || mapped[field] !== undefined) continue;
    if (NUMERIC_FIELDS.has(field)) {
      const key = field as "qtyPerMachine" | "machinesInService" | "unitCost" | "leadTimeDays" | "oemSuggested";
      mapped[key] = toNumber(
        value,
        field === "qtyPerMachine" || field === "oemSuggested"
          ? 1
          : field === "machinesInService"
            ? fleetFallback
            : field === "leadTimeDays"
              ? 21
              : 0,
      );
    } else {
      const key = field as "partNumber" | "description" | "manufacturer" | "machineSystem" | "category";
      mapped[key] = String(value ?? "").trim();
    }
  }
  const partNumber = (mapped.partNumber ?? "").trim();
  if (!partNumber || JUNK_PN.test(partNumber)) return null;
  return {
    partNumber,
    description: mapped.description || partNumber,
    manufacturer: mapped.manufacturer || "Unknown",
    machineSystem: mapped.machineSystem || "Unspecified",
    qtyPerMachine: Math.max(1, mapped.qtyPerMachine ?? 1),
    machinesInService: Math.max(1, mapped.machinesInService ?? fleetFallback),
    unitCost: Math.max(0, mapped.unitCost ?? 0),
    leadTimeDays: Math.max(0, mapped.leadTimeDays ?? 21),
    oemSuggested: Math.max(1, mapped.oemSuggested ?? 1),
    category: (mapped.category || "unspecified").toLowerCase(),
  };
}

function rowsFromSheet(sheet: XLSX.WorkSheet): Record<string, unknown>[] {
  // raw:false keeps SheetJS's formatted text ("w") for each cell, so text-like
  // part numbers keep their leading zeros instead of becoming floats.
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
}

/** Choose the sheet whose first row maps to the most known headers. */
function pickSheet(wb: XLSX.WorkBook): XLSX.WorkSheet | null {
  let bestScore = -1;
  let best: XLSX.WorkSheet = wb.Sheets[wb.SheetNames[0]];
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    const firstRow = (XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: false })[0] ?? []) as unknown[];
    const score = firstRow.reduce<number>(
      (n, cell) => n + (HEADER_MAP[normHeader(String(cell ?? ""))] ? 1 : 0),
      0,
    );
    if (score > bestScore) {
      bestScore = score;
      best = sheet;
    }
  }
  return bestScore > 0 ? best : null;
}

function decodeCsvText(buf: ArrayBuffer): string {
  // UTF-8 (with or without BOM) by default; fall back to UTF-16LE when the file
  // declares a LE BOM or is mostly NUL bytes (UTF-16 without a BOM).
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  let zeros = 0;
  for (let i = 2; i < Math.min(64, bytes.length); i += 2) if (bytes[i] === 0) zeros++;
  if (zeros > 8) return new TextDecoder("utf-16le").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

/** Minimal RFC-4180 CSV row splitter: quoted fields, escaped quotes, CRLF/LF. */
function splitCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === "\n" || ch === "\r") {
      pushField();
      rows.push(row);
      row = [];
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    pushField();
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Detect the delimiter from the first header-ish line (`,` `;` tab, outside quotes). */
function sniffDelimiter(text: string): string {
  const line = text.split(/\r?\n/, 2).find((l) => l && !/^sep=/i.test(l.trim())) ?? "";
  let best = ",";
  let bestCount = 0;
  for (const d of [",", ";", "\t"]) {
    let count = 0;
    let inQuotes = false;
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === d && !inQuotes) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

function csvToRecords(text: string): Record<string, unknown>[] {
  let body = text.replace(/^\ufeff/, "");
  const sepDirective = /^sep=(.);?/i.exec(body);
  let delimiter = sniffDelimiter(body);
  if (sepDirective) {
    delimiter = sepDirective[1] || ",";
    body = body.replace(/^sep=.*(\r?\n)?/i, "");
  }
  const rows = splitCsv(body, delimiter);
  if (!rows.length) return [];
  const headers = rows[0].map((h) => normHeader(h));
  return rows.slice(1).map((cells) => {
    const row: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      if (h) row[h] = cells[i] ?? "";
    });
    return row;
  });
}

export async function parseBomFile(file: File, fleetFallback = 1): Promise<BomLine[]> {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("That file is over 20 MB — trim it down to the spare-parts list.");
  }
  const buf = await file.arrayBuffer();
  const name = file.name.toLowerCase();

  let records: Record<string, unknown>[];
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    records = csvToRecords(decodeCsvText(buf));
  } else {
    const wb = XLSX.read(buf, { type: "array" });
    const sheet = pickSheet(wb);
    if (!sheet) return [];
    records = rowsFromSheet(sheet);
  }

  return records.map((r) => mapRow(r, fleetFallback)).filter((r): r is BomLine => r != null);
}

export function bomToCsv(lines: BomLine[]): string {
  const headers = [
    "Part Number",
    "Description",
    "Manufacturer",
    "Machine/System",
    "Qty Per Machine",
    "Machines in Service",
    "Unit Cost",
    "Lead Time (Days)",
    "OEM Suggested",
    "Category",
  ];
  const body = lines.map((l) =>
    [
      l.partNumber,
      l.description,
      l.manufacturer,
      l.machineSystem,
      l.qtyPerMachine,
      l.machinesInService,
      l.unitCost,
      l.leadTimeDays,
      l.oemSuggested,
      l.category,
    ]
      .map((v) => csvSafe(String(v)))
      .join(","),
  );
  return [headers.map((h) => csvSafe(h)).join(","), ...body].join("\n");
}
