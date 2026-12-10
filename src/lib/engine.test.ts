import { describe, expect, it } from "vitest";
import { DEMO_EQUIPMENT, demoBom } from "./demo-bom";
import {
  applyAllPending,
  applyDecision,
  buildBriefing,
  exportDecisionCsv,
  localAnswer,
  MAX_DECIDED_QTY,
  scrubBom,
} from "./engine";
import { plantCatalog } from "./plant";
import type { BomLine } from "./types";

describe("SpareScrub engine & synthetic demo dataset", () => {
  it("scrubs the 40-line Line 3 robotic weld-cell demo BOM with coherent invariants and savings", () => {
    const summary = scrubBom(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName);
    const briefing = buildBriefing(summary);

    expect(summary.parts).toHaveLength(40);
    expect(briefing.coveragePct).toBeGreaterThanOrEqual(70);
    expect(briefing.needsReview).toBeGreaterThan(0);
    expect(briefing.needsReview).toBeLessThan(20);
    expect(briefing.autoSkip).toBeGreaterThan(0);
    expect(briefing.oemSpend).toBeGreaterThan(100_000);
    expect(briefing.savings).toBeGreaterThan(50_000);

    for (const p of summary.parts) {
      expect(Number.isFinite(p.recommendedStock)).toBe(true);
      expect(Number.isFinite(p.incrementalStock)).toBe(true);
      expect(p.incrementalStock).toBeGreaterThanOrEqual(0);
      // Reorder point must never sit below min stock
      if (p.reorderPoint > 0) {
        expect(p.reorderPoint).toBeGreaterThanOrEqual(p.minStock);
      }
    }
  });

  it("keeps demo BOM manufacturers aligned with the plant catalog on exact-matched PNs", () => {
    const byPn = new Map(plantCatalog.map((p) => [p.partNumber, p]));
    for (const line of demoBom) {
      const plant = byPn.get(line.partNumber);
      if (plant) {
        expect(line.manufacturer).toBe(plant.manufacturer);
      }
    }
    // Verify realistic FANUC & Bussmann part numbers replaced legacy placeholders
    expect(byPn.has("A97L-0218-0418")).toBe(true);
    expect(byPn.has("LP-CC-10")).toBe(true);
  });

  it("detects alias and family matches distinctly from exact matches", () => {
    const custom: BomLine[] = [
      {
        partNumber: "FANUC-SRV-265", // alias of A06B-0265-B100
        description: "Servo motor 12kW",
        manufacturer: "FANUC",
        machineSystem: "Robot axes",
        qtyPerMachine: 2,
        machinesInService: 4,
        unitCost: 4820,
        leadTimeDays: 56,
        oemSuggested: 2,
        category: "repairable",
      },
      {
        partNumber: "NEW-OMRON-PROX-99",
        description: "M18 inductive proximity sensor",
        manufacturer: "Omron",
        machineSystem: "Tooling",
        qtyPerMachine: 4,
        machinesInService: 4,
        unitCost: 48,
        leadTimeDays: 5,
        oemSuggested: 8,
        category: "electrical",
      },
    ];
    const summary = scrubBom(custom, "Test cell", "test.csv");
    expect(summary.parts[0].match.quality).toBe("alias");
    expect(summary.parts[1].match.quality).toBe("family");
    expect(summary.parts[1].match.similarNote).toContain("E2E-X7D1-N");
  });

  it("tracks remaining pending work accurately in briefing and settles cleanly on applyAllPending", () => {
    const summary = scrubBom(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName);
    const before = buildBriefing(summary);
    expect(before.needsReview).toBe(before.agenda.length);
    expect(before.needsReview).toBeGreaterThan(0);

    const settled = applyAllPending(summary);
    const after = buildBriefing(settled);
    expect(after.needsReview).toBe(0);
    expect(after.agenda).toHaveLength(0);
    expect(after.headline).toBe("Nothing needs a meeting.");
  });

  it("clamps invalid quantities in applyDecision without producing NaN or Infinity", () => {
    const summary = scrubBom(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName);
    const sample = summary.parts[0];

    expect(applyDecision(sample, NaN).decidedQty).toBe(0);
    expect(applyDecision(sample, -5).decidedQty).toBe(0);
    expect(applyDecision(sample, Infinity).decidedQty).toBe(MAX_DECIDED_QTY);
    expect(applyDecision(sample, MAX_DECIDED_QTY + 500).decidedQty).toBe(MAX_DECIDED_QTY);
  });

  it("exports both Decision and Status columns and neutralizes CSV formula injection", () => {
    const malicious: BomLine[] = [
      {
        partNumber: "=cmd|' /C calc'!A0",
        description: "+HYPERLINK(\"http://example.com\")",
        manufacturer: "TestOEM",
        machineSystem: "Cell",
        qtyPerMachine: 1,
        machinesInService: 1,
        unitCost: 1200,
        leadTimeDays: 30,
        oemSuggested: 2,
        category: "wear",
      },
    ];
    const summary = scrubBom(malicious, "Cell A", "mal.csv");
    const csv = exportDecisionCsv(summary);
    const [headerLine, rowLine] = csv.split("\n");

    expect(headerLine).toContain('"Decision"');
    expect(headerLine).toContain('"Status"');
    expect(rowLine).toContain('"\'=cmd|\' /C calc\'!A0"');
    expect(rowLine).toContain('"\'+HYPERLINK(""http://example.com"")"');
    expect(rowLine).toContain('"needs_review"');
    expect(rowLine).toContain('"pending"');
  });

  it("answers offline 'Ask why' questions deterministically and avoids false regex matches", () => {
    const summary = scrubBom(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName);
    const motor = summary.parts.find((p) => p.line.partNumber === "A06B-0265-B100")!;
    const uniqueHarness = summary.parts.find((p) => p.line.partNumber === "HARNESS-GUN-L3-UNIQUE")!;

    expect(localAnswer("Why this qty?", motor, summary)).toContain(motor.rationale);
    expect(localAnswer("Why not the OEM qty?", motor, summary)).toContain("sister machines");
    expect(localAnswer("What is the lead time?", motor, summary)).toContain("56 days");
    expect(localAnswer("What does history say?", motor, summary)).toContain("3 issues in 24 months");
    expect(localAnswer("What does history say?", uniqueHarness, summary)).toContain("No issues against this part number");
    expect(localAnswer("How much does it save?", motor, summary)).toContain("Delta vs OEM");
    expect(localAnswer("What similar parts are in this BOM?", motor, summary)).toContain("FANUC");

    // "default" contains "lt" — must NOT trigger lead-time branch
    const defaultAnswer = localAnswer("What is the default recommendation?", motor, summary);
    expect(defaultAnswer).toContain(motor.rationale);
    expect(defaultAnswer).not.toMatch(/^Lead time is /);
  });
});
