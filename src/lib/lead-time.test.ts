import { describe, expect, it } from "vitest";
import { demoBom } from "./demo-bom";
import { applyDecision, exportDecisionCsv, scrubBom } from "./engine";
import { compareLeadTimes, exportScenarioCsv, parseBudget } from "./lead-time";

const sample = scrubBom(demoBom, "Line 3", "demo.csv");

describe("Lead time scenarios", () => {
  it("reconciles the Line 3 example and includes triage-only changes", () => {
    const scenario = compareLeadTimes(sample, 30);
    expect(scenario.baseCents).toBe(4_655_400);
    expect(scenario.delayedCents).toBe(5_012_400);
    expect(scenario.changes.map((r) => r.delta)).toEqual([285_000, 72_000, 0, 0]);
    expect(scenario.newReviews).toBe(2);
    expect(scenario.changes.reduce((sum, r) => sum + r.delta, 0))
      .toBe(scenario.delayedCents - scenario.baseCents);
  });

  it("scopes the delay to one manufacturer while keeping the full BOM in the total", () => {
    const scenario = compareLeadTimes(sample, 30, "Gems");
    expect(scenario.changes.map((r) => r.after.line.partNumber)).toEqual(["FLOW-SW-1/2"]);
    expect(scenario.newReviews).toBe(1);
    expect(scenario.delayedCents).toBe(4_655_400);
    expect(scenario.rows[0].after.line.leadTimeDays).toBe(demoBom[0].leadTimeDays);
  });

  it("keeps repeated identifiers separate and ignores reviewed quantities without changing them", () => {
    const input = scrubBom([demoBom[4], { ...demoBom[4], leadTimeDays: 2 }], "Cell", "bom.csv");
    input.parts[0] = applyDecision(input.parts[0], 12, "Approved override");
    const snapshot = exportDecisionCsv(input);
    const scenario = compareLeadTimes(input, 30);
    expect(scenario.rows.map((r) => r.after.line.leadTimeDays)).toEqual([65, 32]);
    expect(scenario.baseCents).toBe(0);
    expect(scenario.changes.map((r) => r.lineNumber)).toEqual([1]);
    expect(exportDecisionCsv(input)).toBe(snapshot);
  });

  it("treats zero delay as an identity and rejects invalid scenarios", () => {
    expect(compareLeadTimes(sample, 0).changes).toEqual([]);
    for (const days of [-1, 1.5, 91, NaN, Infinity]) {
      expect(() => compareLeadTimes(sample, days)).toThrow(RangeError);
    }
  });

  it("flags unpriced buys and neutralizes spreadsheet formulas in a separate export", () => {
    const line = { ...demoBom[0], partNumber: "=1+1", manufacturer: "+vendor", unitCost: 0 };
    const input = scrubBom([line], "Cell", "bom.csv");
    const scenario = compareLeadTimes(input, 30, "+vendor");
    expect(scenario.missingPrices).toBe(1);
    const csv = exportScenarioCsv(scenario, 5_000_000);
    expect(csv).toContain(`"Planning only","30","'+vendor","50000","1","'=1+1"`);
    expect(csv).toContain('"","","","Price needed"');
    expect(csv).not.toContain("Agreed Qty");
  });

  it("withholds an unsafe budget comparison when extended costs overflow", () => {
    const input = scrubBom([{ ...demoBom[0], partNumber: "NEW", manufacturer: "Test", unitCost: 1e18 }],
      "Cell", "bom.csv");
    expect(compareLeadTimes(input, 60).validTotals).toBe(false);
  });

  it("preserves a zero budget and rejects malformed, negative and unsafe entries", () => {
    expect(parseBudget("0")).toBe(0);
    expect(parseBudget(" 50,000 ")).toBe(5_000_000);
    for (const value of ["", "5,00", "2.5", "1e7", "-3", "999999999999999"]) {
      expect(parseBudget(value)).toBeNull();
    }
  });
});
