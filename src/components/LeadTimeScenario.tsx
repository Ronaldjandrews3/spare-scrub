import { useMemo, useState } from "react";
import { ChevronDown, Download, Timer } from "lucide-react";
import { compareLeadTimes, delayOptions, exportScenarioCsv, parseBudget } from "@/lib/lead-time";
import { partsPhrase } from "@/lib/format";
import type { ScrubSummary } from "@/lib/types";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
function amount(cents: number) {
  return usd.format(cents / 100);
}

const triage = { auto_stock: "Buy", auto_skip: "Skip", needs_review: "Review" };

type Props = {
  summary: ScrubSummary;
  onExport: (csv: string) => void;
};

export default function LeadTimeScenario(props: Props) {
  // Defer the first model run until requested, then keep inputs while collapsed.
  const [open, setOpen] = useState<boolean | null>(null);
  return (
    <section className="overflow-hidden rounded-md border border-line bg-white/70">
      <h3>
        <button
          type="button"
          aria-expanded={!!open}
          aria-controls="lead-scenario"
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-3 bg-charcoal p-4 text-left text-paper hover:bg-ink focus-visible:-outline-offset-4 sm:p-6"
        >
          <Timer aria-hidden size={24} className="shrink-0 text-signal" />
          <span className="flex-1">
            <span className="block text-xs text-signal uppercase">Lead time scenario</span>
            <span className="display mt-1 block text-xl sm:text-2xl">What if suppliers run late?</span>
          </span>
          <span className="hidden text-sm sm:block">{open ? "Close" : "Test the budget"}</span>
          <ChevronDown aria-hidden size={18} className={open ? "rotate-180" : ""} />
        </button>
      </h3>
      <div id="lead-scenario" hidden={!open}>
        {open !== null && <Comparison {...props} />}
      </div>
    </section>
  );
}

function Comparison({ summary, onExport }: Props) {
  const [days, setDays] = useState(30);
  const [manufacturer, setManufacturer] = useState("");
  const [budget, setBudget] = useState("");
  const [showAll, setShowAll] = useState(false);
  const manufacturers = useMemo(
    () => Array.from(new Set(summary.parts.map((p) => p.line.manufacturer))).sort(),
    [summary],
  );
  const scenario = useMemo(() => compareLeadTimes(summary, days, manufacturer), [summary, days, manufacturer]);
  const { baseCents, delayedCents, changes, missingPrices, newReviews } = scenario;
  const cap = parseBudget(budget);
  const invalid = cap === null && budget.trim() !== "";
  const gap = cap === null || missingPrices > 0 ? null : cap - delayedCents;
  const max = Math.max(1, baseCents, delayedCents, cap ?? 0);

  return (
    <div className="p-4 sm:p-6">
      <p className="text-sm leading-relaxed text-muted">
        Both totals use the full BOM and the original model, excluding meeting overrides. Try 30 extra days
        against a $50,000 budget. This scenario leaves your quantities, notes and review queue unchanged.
      </p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.55fr_1fr]">
        <label className="min-w-0 text-sm font-semibold">
          Manufacturer
          <select value={manufacturer} onChange={(e) => setManufacturer(e.target.value)}
            className="mt-2 block h-11 w-full rounded-md border border-line bg-white px-2 font-normal">
            <option value="">All manufacturers</option>
            {manufacturers.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <fieldset className="min-w-0 sm:order-last sm:col-span-2 lg:order-none lg:col-span-1">
          <legend className="text-sm font-semibold">Extra days</legend>
          <div className="mt-2 grid grid-cols-6 rounded-md border border-line bg-paper p-1 font-mono text-sm">
            {delayOptions.map((n) => (
              <button type="button" key={n} aria-pressed={days === n}
                onClick={() => setDays(n)}
                className={`h-9 rounded-sm ${days === n ? "bg-signal text-ink" : "hover:bg-paper-2"}`}>
                {n}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="min-w-0 text-sm font-semibold">
          Launch budget (USD)
          <input inputMode="numeric" placeholder="Optional" value={budget}
            aria-invalid={invalid} aria-describedby={invalid ? "budget-error" : undefined}
            onChange={(e) => setBudget(e.target.value)}
            className="mt-2 block h-11 w-full rounded-md border border-line bg-white px-3 font-normal tabular-nums" />
          {invalid && <span id="budget-error" className="mt-1 block font-normal text-rose">Enter whole dollars, e.g. 50,000.</span>}
        </label>
      </div>

      {!scenario.validTotals ? (
        <p role="alert" className="mt-5 text-rose">Check the BOM values. The projected costs exceed the supported range.</p>
      ) : (
        <>
          <div className="mt-5 border-y border-line py-5 tabular-nums">
            <div className="space-y-3">
              {[
                { label: "Original buy", value: baseCents, color: "bg-charcoal" },
                { label: `With ${days}-day delay`, value: delayedCents, color: "bg-signal" },
              ].map(({ label, value, color }) => (
                <div key={label} className="grid grid-cols-2 items-center gap-2 text-sm sm:grid-cols-[9rem_1fr_8rem]">
                  <span>{label}</span>
                  <div aria-hidden className="relative order-last col-span-2 h-3 bg-paper-2 sm:order-none sm:col-span-1">
                    <div className={`h-full motion-safe:transition-[width] ${color}`}
                      style={{ width: `${100 * value / max}%` }} />
                    {gap !== null && cap !== null && (
                      <div className="absolute -top-1 h-[calc(100%+0.5rem)] w-0.5 -translate-x-px bg-ink"
                        style={{ left: `${100 * cap / max}%` }} />
                    )}
                  </div>
                  <span className="text-right font-mono [overflow-wrap:anywhere]">{amount(value)}</span>
                </div>
              ))}
            </div>
            <div role="status" className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line pt-3">
              {missingPrices ? (
                <p className="text-sm text-rose">
                  Priced buys only. Add prices for {partsPhrase(missingPrices, "line")} to compare the budget.
                </p>
              ) : (
                <>
                  <p className="display text-2xl">
                    {delayedCents === baseCents ? "No change in cost" :
                      `${amount(Math.abs(delayedCents - baseCents))} ${delayedCents > baseCents ? "more" : "less"}`}
                  </p>
                  {gap !== null && (
                    <p className={`text-sm font-semibold ${gap < 0 ? "text-rose" : "text-sage"}`}>
                      {gap === 0 ? "At budget" : `${amount(Math.abs(gap))} ${gap < 0 ? "over budget" : "remaining"}`}
                    </p>
                  )}
                </>
              )}
              <p className="w-full text-sm text-muted">
                {partsPhrase(changes.length, "line")} with a different buy or triage decision · {partsPhrase(newReviews, "new review flag")}
              </p>
            </div>
          </div>
          {changes.length > 0 && (
            <ol className="mt-3 divide-y divide-line">
              {(showAll ? changes : changes.slice(0, 4)).map(({ before, after, lineNumber, delta, needsPrice }) => (
                <li key={lineNumber} className="grid gap-2 py-4 text-sm sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7.5rem] sm:items-start">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="font-semibold">{before.line.description}</p>
                    <p className="mt-1 text-xs text-muted">Line {lineNumber} · {before.line.manufacturer} · {before.line.partNumber}</p>
                  </div>
                  <div className="tabular-nums">
                    <p>{before.line.leadTimeDays} → {after.line.leadTimeDays} days · Buy {before.incrementalStock} → {after.incrementalStock}</p>
                    <p className="mt-1 text-xs text-muted">
                      {before.onHand} on hand · {before.decision !== after.decision && `${triage[before.decision]} → `}
                      <strong className={after.decision === "needs_review" ? "text-rose" : "text-charcoal"}>{triage[after.decision]}</strong>
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums sm:text-right">
                    {needsPrice ? "Price needed" : delta === 0 ? "No cost change" : `${delta > 0 ? "+" : ""}${amount(delta)}`}
                  </span>
                  <details className="text-sm sm:col-span-3">
                    <summary className="w-fit cursor-pointer text-rust hover:underline">
                      Model inputs<span className="sr-only"> for BOM line {lineNumber}</span>
                    </summary>
                    <p className="mt-2 rounded-md bg-paper px-3 py-2 leading-relaxed text-muted">
                      {needsPrice ? "Price needed" : usd.format(before.line.unitCost) + " each"} ·
                      {" "}Target stock {before.recommendedStock} → {after.recommendedStock} ·
                      {" "}Safety stock {before.safetyStock} → {after.safetyStock} ·
                      {" "}Reorder point {before.reorderPoint} → {after.reorderPoint}
                      {after.decision === "needs_review" && after.reviewReasons.length > 0 && (
                        <span className="block">Flagged for review · {after.reviewReasons.join(" · ")}</span>
                      )}
                    </p>
                  </details>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
            <button type="button" disabled={invalid} onClick={() => onExport(exportScenarioCsv(scenario, cap))}
              className="inline-flex items-center gap-2 rounded-md border border-line px-4 py-2.5 hover:bg-paper disabled:opacity-50">
              <Download size={15} aria-hidden /> Export scenario CSV
            </button>
            {changes.length > 4 && (
              <button type="button" className="py-2 text-rust hover:underline" onClick={() => setShowAll(!showAll)}>
                {showAll ? "Show top four" : `See all ${changes.length} changes`}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
