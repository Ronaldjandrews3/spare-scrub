import type { BomLine } from "./types";
import * as XLSX from "xlsx";

const HEADER_MAP: Record<string, keyof BomLine | "skip"> = {
  "part number": "partNumber",
  partnumber: "partNumber",
  part_number: "partNumber",
  pn: "partNumber",
  material: "partNumber",
  "material number": "partNumber",
  "item number": "partNumber",
  item: "partNumber",
  description: "description",
  desc: "description",
  name: "description",
  "part description": "description",
  manufacturer: "manufacturer",
  mfr: "manufacturer",
  vendor: "manufacturer",
  supplier: "manufacturer",
  oem: "manufacturer",
  "machine/system": "machineSystem",
  machine: "machineSystem",
  system: "machineSystem",
  equipment: "machineSystem",
  asset: "machineSystem",
  "qty per machine": "qtyPerMachine",
  "qty/machine": "qtyPerMachine",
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
  each: "unitCost",
  "lead time (days)": "leadTimeDays",
  "lead time": "leadTimeDays",
  leadtime: "leadTimeDays",
  lt: "leadTimeDays",
  "oem suggested": "oemSuggested",
  "oem qty": "oemSuggested",
  "recommended qty": "oemSuggested",
  "suggested qty": "oemSuggested",
  "spare qty": "oemSuggested",
  category: "category",
  type: "category",
};

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ").trim();
}

function toNumber(v: unknown, fallback: number): number {
  if (v == null || v === "") return fallback;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : fallback;
}

function mapRow(row: Record<string, unknown>, fleetFallback: number): BomLine | null {
  const mapped: Partial<BomLine> = {};
  for (const [rawKey, value] of Object.entries(row)) {
    const field = HEADER_MAP[normHeader(rawKey)];
    if (!field || field === "skip") continue;
    if (
      field === "qtyPerMachine" ||
      field === "machinesInService" ||
      field === "unitCost" ||
      field === "leadTimeDays" ||
      field === "oemSuggested"
    ) {
      mapped[field] = toNumber(value, field === "qtyPerMachine" || field === "oemSuggested" ? 1 : field === "machinesInService" ? fleetFallback : field === "leadTimeDays" ? 21 : 0);
    } else {
      mapped[field] = String(value ?? "").trim();
    }
  }
  const partNumber = (mapped.partNumber ?? "").trim();
  if (!partNumber) return null;
  return {
    partNumber,
    description: mapped.description || partNumber,
    manufacturer: mapped.manufacturer || "Unknown",
    machineSystem: mapped.machineSystem || "Unspecified",
    qtyPerMachine: mapped.qtyPerMachine ?? 1,
    machinesInService: mapped.machinesInService ?? fleetFallback,
    unitCost: mapped.unitCost ?? 0,
    leadTimeDays: mapped.leadTimeDays ?? 21,
    oemSuggested: mapped.oemSuggested ?? 1,
    category: mapped.category || "unspecified",
  };
}

function rowsFromSheet(sheet: XLSX.WorkSheet): Record<string, unknown>[] {
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
}

export async function parseBomFile(file: File, fleetFallback = 1): Promise<BomLine[]> {
  const buf = await file.arrayBuffer();
  const name = file.name.toLowerCase();
  let rows: Record<string, unknown>[] = [];

  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const text = new TextDecoder().decode(buf);
    const wb = XLSX.read(text, { type: "string" });
    rows = rowsFromSheet(wb.Sheets[wb.SheetNames[0]]);
  } else {
    const wb = XLSX.read(buf, { type: "array" });
    rows = rowsFromSheet(wb.Sheets[wb.SheetNames[0]]);
  }

  return rows.map((r) => mapRow(r, fleetFallback)).filter((r): r is BomLine => r != null);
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
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(","),
  );
  return [headers.join(","), ...body].join("\n");
}
