import { scrubBom } from "./engine";
import { csvSafe } from "./format";
import type { ScrubSummary } from "./types";

export const delayOptions = [0, 7, 14, 30, 60, 90] as const;

/** Compare the original and delayed models independently of any meeting decisions. */
export function compareLeadTimes(summary: ScrubSummary, days: number, manufacturer = "") {
  if (!Number.isInteger(days) || days < 0 || days > 90) {
    throw new RangeError("Enter a delay of 0–90 whole days.");
  }

  // Keep the original BOM order. The same part may appear on multiple systems.
  const lines = summary.parts.map(({ line }) =>
    !manufacturer || line.manufacturer === manufacturer
      ? { ...line, leadTimeDays: line.leadTimeDays + days }
      : line,
  );
  const delayed = scrubBom(lines, summary.equipmentName, summary.sourceName);
  let baseCents = 0;
  let delayedCents = 0;
  let missingPrices = 0;
  let newReviews = 0;

  const rows = delayed.parts.map((after, index) => {
    const before = summary.parts[index];
    const price = before.line.unitCost;
    const needsPrice = Math.max(before.incrementalStock, after.incrementalStock) > 0 && price <= 0;
    if (needsPrice) missingPrices++;
    // Round each extended amount, retaining fractional-cent unit prices.
    const original = Math.round(before.incrementalStock * price * 100);
    const projected = Math.round(after.incrementalStock * price * 100);
    baseCents += original;
    delayedCents += projected;
    if (after.decision === "needs_review" && before.decision !== "needs_review") newReviews++;

    return {
      lineNumber: index + 1,
      before,
      after,
      original,
      projected,
      needsPrice,
      delta: projected - original,
    };
  });
  const changes = rows
    .filter(({ before, after }) =>
      before.incrementalStock !== after.incrementalStock || before.decision !== after.decision,
    )
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.lineNumber - b.lineNumber);

  return {
    days, manufacturer, baseCents, delayedCents, missingPrices, newReviews, rows, changes,
    validTotals: Number.isSafeInteger(baseCents) && Number.isSafeInteger(delayedCents),
  };
}

type Scenario = ReturnType<typeof compareLeadTimes>;

/** Whole USD, optionally grouped with thousands separators. Blank means no cap. */
export function parseBudget(value: string): number | null {
  const raw = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) return null;
  const cents = Number(raw.replaceAll(",", "")) * 100;
  return Number.isSafeInteger(cents) ? cents : null;
}

export function exportScenarioCsv(scenario: Scenario, budgetCents: number | null) {
  const headers = [
    "Scenario only", "Delay days", "Manufacturer filter", "Budget USD", "BOM line", "Part number",
    "Description", "Manufacturer", "System", "Base lead days", "Scenario lead days", "On hand",
    "Unit price USD", "Base model buy", "Scenario model buy", "Base triage", "Scenario triage",
    "Base USD", "Scenario USD", "Change USD", "Pricing", "Base target", "Scenario target",
    "Base safety stock", "Scenario safety stock", "Base reorder point", "Scenario reorder point",
    "Scenario review reasons",
  ];
  const body = scenario.rows.map(({ lineNumber, before, after, original, projected, needsPrice, delta }) => [
    "Planning only", scenario.days, scenario.manufacturer || "All manufacturers",
    budgetCents === null ? "" : budgetCents / 100, lineNumber, before.line.partNumber,
    before.line.description, before.line.manufacturer, before.line.machineSystem, before.line.leadTimeDays,
    after.line.leadTimeDays, before.onHand, before.line.unitCost, before.incrementalStock,
    after.incrementalStock, before.decision, after.decision,
    needsPrice ? "" : original / 100, needsPrice ? "" : projected / 100, needsPrice ? "" : delta / 100,
    needsPrice ? "Price needed" : "", before.recommendedStock, after.recommendedStock,
    before.safetyStock, after.safetyStock, before.reorderPoint, after.reorderPoint,
    after.decision === "needs_review" ? after.reviewReasons.join(" / ") : "",
  ]);
  return [headers, ...body].map((row) => row.map((cell) => csvSafe(String(cell))).join(",")).join("\n");
}
