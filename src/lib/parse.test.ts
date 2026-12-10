import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { demoBom } from "./demo-bom";
import { bomToCsv, parseBomFile } from "./parse";

function csvFile(content: string, name = "bom.csv"): File {
  return new File([content], name, { type: "text/csv" });
}

describe("BOM parser (CSV & Excel)", () => {
  it("round-trips the 40-line demo BOM template including Machine/System and Qty Per Machine", async () => {
    const csv = bomToCsv(demoBom);
    const parsed = await parseBomFile(csvFile(csv, "template.csv"), 4);

    expect(parsed).toHaveLength(demoBom.length);
    expect(parsed[0]).toMatchObject({
      partNumber: "A06B-0265-B100",
      description: "AC servo motor 12kW",
      manufacturer: "FANUC",
      machineSystem: "Robot axes",
      qtyPerMachine: 6,
      machinesInService: 4,
      unitCost: 4820,
      leadTimeDays: 56,
      oemSuggested: 4,
      category: "repairable",
    });
    // Quoted inch mark in description survives CSV round-trip
    const frl = parsed.find((p) => p.partNumber === "LF-20-D-5M-MAXI");
    expect(frl?.description).toBe('Air filter / regulator 1/2"');
  });

  it("preserves leading zeros and scientific-looking part numbers as literal text", async () => {
    const csv = [
      "Part Number,Description,Unit Cost,OEM Suggested",
      "0012345,Shim kit,$12.50,4",
      "1E5,Optical sensor,$85,2",
    ].join("\n");
    const parsed = await parseBomFile(csvFile(csv), 2);
    expect(parsed.map((p) => p.partNumber)).toEqual(["0012345", "1E5"]);
    expect(parsed[0].machinesInService).toBe(2);
  });

  it("handles sep=; directives, quoted commas, EU decimals, accounting negatives, and blank numeric cells", async () => {
    const csv = [
      "sep=;",
      "P/No;Part Description;Make/Model;Unit Price;Lead Time Days;OEM Qty;Category",
      'PN-100;"Valve, 24VDC ""Heavy""";Festo;€1.234,56;   ;2;Consumable',
      "PN-200;Bracket;Generic;(500);-10;0;Hardware",
      "Total;;;1234.56;;;",
      "N/A;Placeholder;;10;5;1;wear",
    ].join("\r\n");

    const parsed = await parseBomFile(csvFile(csv), 4);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      partNumber: "PN-100",
      description: 'Valve, 24VDC "Heavy"',
      manufacturer: "Festo",
      unitCost: 1234.56,
      leadTimeDays: 21, // blank whitespace falls back to default 21, not 0
      oemSuggested: 2,
      category: "consumable",
    });
    // Clamped non-negative cost/lead and min 1 suggested qty
    expect(parsed[1]).toMatchObject({
      partNumber: "PN-200",
      unitCost: 0,
      leadTimeDays: 0,
      oemSuggested: 1,
      category: "hardware",
    });
  });

  it("lets the first mapped part-number column win over later Material/Item columns", async () => {
    const csv = [
      "Part #,Material,Item,Description",
      "A06B-0265-B100,ALT-999,1,Servo motor",
    ].join("\n");
    const parsed = await parseBomFile(csvFile(csv), 1);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].partNumber).toBe("A06B-0265-B100");
  });

  it("decodes UTF-16LE CSV files with BOM", async () => {
    const text = "Part Number,Description\nUTF16-01,Weld cable\n";
    const buf = new ArrayBuffer(2 + text.length * 2);
    const view = new Uint8Array(buf);
    view[0] = 0xff;
    view[1] = 0xfe;
    for (let i = 0; i < text.length; i++) {
      view[2 + i * 2] = text.charCodeAt(i) & 0xff;
      view[2 + i * 2 + 1] = text.charCodeAt(i) >> 8;
    }
    const file = new File([buf], "utf16.csv", { type: "text/csv" });
    const parsed = await parseBomFile(file, 3);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].partNumber).toBe("UTF16-01");
    expect(parsed[0].machinesInService).toBe(3);
  });

  it("picks the BOM worksheet in multi-sheet Excel workbooks and preserves formatted leading zeros", async () => {
    const wb = XLSX.utils.book_new();
    const readmeSheet = XLSX.utils.aoa_to_sheet([["Notes"], ["See tab 2 for spare parts"]]);
    const bomSheet = XLSX.utils.aoa_to_sheet([
      ["Part Number", "Description", "Manufacturer", "Unit Cost", "OEM Suggested"],
      ["004410", "Safety relay", "Allen-Bradley", 265, 4],
    ]);
    XLSX.utils.book_append_sheet(wb, readmeSheet, "ReadMe");
    XLSX.utils.book_append_sheet(wb, bomSheet, "Spares");
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

    const file = new File([bytes], "weld-cell.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const parsed = await parseBomFile(file, 4);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      partNumber: "004410",
      description: "Safety relay",
      manufacturer: "Allen-Bradley",
      unitCost: 265,
      oemSuggested: 4,
    });
  });

  it("rejects uploads larger than 20 MB", async () => {
    const big = new File([new Uint8Array(20 * 1024 * 1024 + 1)], "huge.csv", { type: "text/csv" });
    await expect(parseBomFile(big)).rejects.toThrow(/20 MB/i);
  });
});
