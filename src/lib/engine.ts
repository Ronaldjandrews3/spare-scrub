import { plantCatalog } from "./plant";
import { csvSafe } from "./format";
import type {
  BomLine,
  Briefing,
  Criticality,
  Decision,
  MatchQuality,
  PlantPart,
  ScrubResult,
  ScrubSummary,
  Trend,
  UsageHit,
} from "./types";

function normalizePn(pn: string): string {
  return pn.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((t) => t.length > 2 && !["the", "and", "for", "with"].includes(t)),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function mean(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return mean(xs) * 0.35;
  const m = mean(xs);
  const v = xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(v);
}

function trendFrom(months: number[]): Trend {
  if (months.length < 8) return "none";
  const mid = Math.floor(months.length / 2);
  const first = mean(months.slice(0, mid));
  const second = mean(months.slice(mid));
  if (first < 0.05 && second < 0.05) return months.every((m) => m === 0) ? "none" : "stable";
  if (second > first * 1.25) return "rising";
  if (second < first * 0.75) return "falling";
  return "stable";
}

function catalogIndex() {
  const byNorm = new Map<string, PlantPart>();
  const byAlias = new Map<string, PlantPart>();
  for (const p of plantCatalog) {
    byNorm.set(normalizePn(p.partNumber), p);
    for (const a of p.aliases) byAlias.set(normalizePn(a), p);
  }
  return { byNorm, byAlias };
}

const INDEX = catalogIndex();

function matchPlant(line: BomLine): UsageHit {
  const key = normalizePn(line.partNumber);
  const direct = INDEX.byNorm.get(key);
  if (direct) {
    return hitFromPlant(direct, "exact");
  }
  const aliased = INDEX.byAlias.get(key);
  if (aliased) {
    return hitFromPlant(aliased, "alias");
  }

  const lineTok = tokens(`${line.description} ${line.manufacturer}`);
  let best: { part: PlantPart; score: number } | null = null;
  for (const p of plantCatalog) {
    if (p.manufacturer.toLowerCase() !== line.manufacturer.toLowerCase() && line.manufacturer !== "Unknown") {
      const mfrClose = p.manufacturer.toLowerCase().includes(line.manufacturer.toLowerCase()) ||
        line.manufacturer.toLowerCase().includes(p.manufacturer.toLowerCase());
      if (!mfrClose) continue;
    }
    const score = jaccard(lineTok, tokens(`${p.description} ${p.manufacturer} ${p.family}`));
    if (!best || score > best.score) best = { part: p, score };
  }

  if (best && best.score >= 0.45) {
    const h = hitFromPlant(best.part, "family");
    h.similarNote = `Closest plant match is ${best.part.partNumber} (${best.part.description}).`;
    return h;
  }

  return {
    quality: "none",
    annualUsage: 0,
    monthlyUsage: 0,
    stdDevMonthly: 0,
    trend: "none",
  };
}

function hitFromPlant(p: PlantPart, quality: MatchQuality): UsageHit {
  const monthly = mean(p.usage24mo);
  return {
    quality,
    plantPart: p,
    annualUsage: monthly * 12,
    monthlyUsage: monthly,
    stdDevMonthly: stdev(p.usage24mo),
    trend: trendFrom(p.usage24mo),
  };
}

function classifyCriticality(line: BomLine, monthly: number, installed: number): Criticality {
  const expensive = line.unitCost >= 2500;
  const longLead = line.leadTimeDays >= 45;
  const safety = /safety|scanner|relay|e-stop|estop/.test(`${line.category} ${line.description}`.toLowerCase());
  const hardware = line.category === "hardware" || line.unitCost < 5;
  if (hardware) return "low";
  if (safety || (longLead && expensive) || (monthly > 0.4 && longLead)) return "high";
  if (expensive || longLead || installed > 20 || monthly > 2) return "medium";
  if (monthly < 0.05 && line.unitCost < 150) return "low";
  return monthly > 0.2 ? "medium" : "low";
}

function zFor(c: Criticality): number {
  return c === "high" ? 1.65 : c === "medium" ? 1.28 : 1.04;
}

function ceil(n: number): number {
  return Math.max(0, Math.ceil(n - 1e-9));
}

function projectedMonthly(monthly: number, sisterAssets: number, newMachines: number, unitCost: number): number {
  if (monthly > 0 && sisterAssets > 0) {
    return monthly * ((sisterAssets + newMachines) / sisterAssets) * 1.12;
  }
  if (monthly > 0) return monthly * 1.22;
  if (unitCost >= 4000) return 0.04;
  return (Math.max(newMachines, 1) * 0.07) / 12;
}

function stockLevels(opts: {
  monthly: number;
  std: number;
  leadDays: number;
  criticality: Criticality;
  unitCost: number;
  newMachines: number;
  onHand: number;
  sisterAssets: number;
  category: string;
}): { recommended: number; safety: number; min: number; max: number; rop: number; incremental: number } {
  const { monthly, std, leadDays, criticality, unitCost, newMachines, onHand, sisterAssets, category } = opts;
  const ltMonths = Math.max(leadDays / 30, 0.2);

  if (category === "hardware" && unitCost < 2) {
    return { recommended: 0, safety: 0, min: 0, max: 0, rop: 0, incremental: 0 };
  }

  const demand = projectedMonthly(monthly, sisterAssets, newMachines, unitCost);
  const ltd = demand * ltMonths;
  const scale = sisterAssets > 0 ? (sisterAssets + newMachines) / sisterAssets : 1.12;
  const sigma = Math.max(std * scale, demand * 0.35);
  const safety = zFor(criticality) * sigma * Math.sqrt(ltMonths);

  let target = ltd + safety;
  if (category === "consumable") target = Math.max(target, demand * Math.max(2.5, ltMonths + 1));
  if (unitCost >= 8000) target = onHand > 0 ? 0 : leadDays >= 45 ? 1 : 0;
  else if (unitCost >= 5000) target = Math.min(target, monthly > 0.08 ? 2 : 1);

  let recommended = ceil(target);
  if (criticality === "high" && recommended < 1 && (leadDays >= 21 || unitCost >= 400)) {
    recommended = 1;
  }
  if (unitCost >= 8000) {
    recommended = onHand > 0 ? onHand : recommended;
  }

  let incremental = Math.max(0, recommended - onHand);
  if (unitCost >= 8000 && onHand > 0) incremental = 0;

  const min = recommended === 0 ? 0 : Math.max(category === "consumable" ? ceil(demand) : 0, ceil(safety) || (incremental > 0 ? 1 : 0));
  const max = recommended === 0 ? 0 : recommended + Math.max(1, ceil(demand));

  let rop = recommended === 0 ? 0 : ceil(ltd + safety);
  // The reorder point must never sit below the minimum, or a buyer acting on it
  // would immediately violate the min they were just handed.
  if (rop > 0 && min > rop) rop = min;

  return {
    recommended,
    safety: ceil(safety),
    min,
    max,
    rop,
    incremental,
  };
}

function decide(args: {
  line: BomLine;
  match: UsageHit;
  incremental: number;
  recommended: number;
  criticality: Criticality;
  confidence: number;
  unitCost: number;
}): { decision: Decision; reasons: string[] } {
  const { line, match, incremental, recommended, criticality, confidence } = args;
  const reasons: string[] = [];
  const oemDelta = Math.abs(line.oemSuggested - incremental);
  const oemDisagree = line.oemSuggested > 0 && (oemDelta >= 2 || incremental === 0 && line.oemSuggested >= 1);
  const expensive = line.unitCost >= 2500;
  const unique = match.quality === "none";
  const longLead = line.leadTimeDays >= 45;

  if (line.category === "hardware" && line.unitCost < 2) {
    return { decision: "auto_skip", reasons: ["Commodity fastener — stores already carries these."] };
  }
  if (incremental === 0 && recommended === 0 && !expensive) {
    return { decision: "auto_skip", reasons: ["No stocking value beyond what is already on the shelf."] };
  }
  if (incremental === 0 && match.quality !== "none" && !expensive && !longLead) {
    return {
      decision: "auto_skip",
      reasons: [
        (match.plantPart?.onHand ?? 0) > 0
          ? "Sister equipment already covers this part in stores."
          : `Rare ${Math.round(match.annualUsage * 10) / 10}/yr demand, short lead — buy on demand rather than stocking.`,
      ],
    };
  }

  if (unique) reasons.push("No plant history for this part number");
  if (expensive) reasons.push(`High unit cost ($${line.unitCost.toLocaleString()})`);
  if (longLead && unique) reasons.push(`${line.leadTimeDays}-day lead time with no usage history`);
  if (oemDisagree && expensive) reasons.push(`OEM wants ${line.oemSuggested}, model wants ${incremental}`);
  if (criticality === "high" && unique) reasons.push("High criticality without data");
  if (confidence < 55 && (expensive || longLead)) reasons.push("Low confidence on an expensive or long-lead item");
  if (match.plantPart?.onHand === 0 && expensive) reasons.push("Nothing on hand today");

  const needsHuman =
    reasons.length >= 2 ||
    (expensive && (unique || oemDisagree || incremental !== line.oemSuggested)) ||
    (unique && (longLead || line.unitCost >= 500)) ||
    (line.unitCost * Math.max(incremental, line.oemSuggested) >= 8000);

  if (needsHuman) return { decision: "needs_review", reasons };
  if (incremental === 0) return { decision: "auto_skip", reasons: reasons.length ? reasons : ["Already covered."] };
  return { decision: "auto_stock", reasons: [] };
}

function confidenceOf(match: UsageHit, line: BomLine): number {
  let s = 42;
  if (match.quality === "exact") s += 28;
  else if (match.quality === "alias") s += 24;
  else if (match.quality === "family") s += 12;
  if (match.plantPart) {
    const issues = match.plantPart.usage24mo.reduce((a, b) => a + b, 0);
    if (issues >= 12) s += 14;
    else if (issues >= 4) s += 10;
    else if (issues >= 1) s += 6;
    if (match.trend === "stable") s += 8;
    if (match.trend === "rising") s += 5;
  }
  if (line.category === "hardware") s += 10;
  return Math.min(96, s);
}

function bulletsFor(r: {
  line: BomLine;
  match: UsageHit;
  incremental: number;
  recommended: number;
  criticality: Criticality;
  onHand: number;
}): string[] {
  const { line, match, incremental, onHand } = r;
  const out: string[] = [];
  const p = match.plantPart;
  if (p) {
    const used = p.usage24mo.reduce((a, b) => a + b, 0);
    out.push(
      `${used} issued in 24 months across ${p.sisterAssets} similar machines. ${onHand} on hand (min ${p.min} / max ${p.max}).`,
    );
    if (p.lastIssue) out.push(`Last stores issue ${p.lastIssue}.`);
    if (p.notes) out.push(p.notes);
  } else {
    out.push("No matching issues in the last 24 months of plant history.");
  }
  if (match.similarNote) out.push(match.similarNote);
  out.push(`OEM suggested qty is ${line.oemSuggested}. Model incremental buy is ${incremental}.`);
  out.push(`${line.leadTimeDays} day lead time · $${line.unitCost.toLocaleString()} each.`);
  return out;
}

function rationaleFor(line: BomLine, match: UsageHit, incremental: number, criticality: Criticality): string {
  const p = match.plantPart;
  const used = p ? p.usage24mo.reduce((a, b) => a + b, 0) : 0;
  if (line.category === "hardware") {
    return incremental > 0
      ? `Commodity hardware stores already carries. If crews keep walking for it, put ${incremental} in the cell bins instead of opening a min-max.`
      : "Fastener / commodity. Do not open a min-max for the new cell — pull from existing hardware bins.";
  }
  if (p && incremental === 0) {
    if (p.onHand > 0) {
      return `Stores already holds ${p.onHand} for the ${p.sisterAssets}-machine sister fleet that used ${used} in two years. Adding ${line.machinesInService} machines does not justify another buy.`;
    }
    return `Stores shows 0 on hand, but ${p.sisterAssets} sister machines drew only ${used} in two years. Stock nothing and buy on demand.`;
  }
  if (p) {
    const verb = match.trend === "rising" ? "usage is climbing" : match.trend === "falling" ? "usage is easing" : "usage is steady";
    return `${p.sisterAssets} sister machines, ${used} issues in 24 months, ${verb}. Recommend buying ${incremental} so the combined fleet stays inside a ${criticality}-criticality service level through a ${line.leadTimeDays}-day lead.`;
  }
  if (line.unitCost >= 5000) {
    return `No plant history and a high ticket. Keep ${incremental} as a plant-wide insurance unit rather than matching the OEM suggested qty of ${line.oemSuggested}.`;
  }
  if (incremental === 0) {
    return "Short lead and low downtime risk. Buy on demand rather than parking it in stores.";
  }
  return `No sister history. Stock ${incremental} to cover commissioning and the ${line.leadTimeDays}-day pipeline, then let real issues rewrite the min-max.`;
}

export function scrubBom(lines: BomLine[], equipmentName: string, sourceName: string): ScrubSummary {
  const parts = lines.map((line) => {
    const match = matchPlant(line);
    const p = match.plantPart;
    const installedNew = line.qtyPerMachine * line.machinesInService;
    const sister = p?.sisterAssets ?? 0;
    const onHand = p?.onHand ?? 0;
    const monthly = match.monthlyUsage;
    // A real zero is a real zero: a part with months of all-zero usage has a
    // genuine 0 std dev. The safety formula already floors sigma at demand * 0.35.
    const std = match.stdDevMonthly;
    const criticality = classifyCriticality(line, monthly, installedNew + sister * line.qtyPerMachine);
    const levels = stockLevels({
      monthly,
      std,
      leadDays: line.leadTimeDays,
      criticality,
      unitCost: line.unitCost,
      newMachines: line.machinesInService,
      onHand,
      sisterAssets: sister,
      category: line.category,
    });
    const confidence = confidenceOf(match, line);
    const { decision, reasons } = decide({
      line,
      match,
      incremental: levels.incremental,
      recommended: levels.recommended,
      criticality,
      confidence,
      unitCost: line.unitCost,
    });

    const oemCost = line.oemSuggested * line.unitCost;
    const annualCarryCost = levels.incremental * line.unitCost;
    const result: ScrubResult = {
      line,
      match,
      installedBaseNew: installedNew,
      installedBasePlant: sister * Math.max(line.qtyPerMachine, 1),
      annualUsage: match.annualUsage,
      monthlyUsage: monthly,
      trend: match.trend,
      criticality,
      recommendedStock: levels.recommended,
      incrementalStock: levels.incremental,
      safetyStock: levels.safety,
      minStock: levels.min,
      maxStock: levels.max,
      reorderPoint: levels.rop,
      onHand,
      confidence,
      decision,
      reviewReasons: reasons,
      rationale: rationaleFor(line, match, levels.incremental, criticality),
      bullets: bulletsFor({
        line,
        match,
        incremental: levels.incremental,
        recommended: levels.recommended,
        criticality,
        onHand,
      }),
      annualCarryCost,
      oemCost,
      savingsVsOem: oemCost - annualCarryCost,
      action: decision === "needs_review" ? "pending" : decision === "auto_skip" ? "skipped" : "accepted",
      decidedQty: levels.incremental,
      note: "",
    };
    return result;
  });

  return {
    equipmentName,
    sourceName,
    parts,
    createdAt: new Date().toISOString(),
  };
}

export function buildBriefing(summary: ScrubSummary): Briefing {
  const { parts } = summary;
  const autoStock = parts.filter((p) => p.decision === "auto_stock").length;
  const autoSkip = parts.filter((p) => p.decision === "auto_skip").length;
  const alreadyCovered = parts.filter((p) => p.decision === "auto_skip" && p.onHand > 0).length;
  // The briefing tracks outstanding user work, not the model's original split —
  // once every flagged part has been accepted or skipped, nothing needs a human.
  const needsReview = parts.filter((p) => p.action === "pending").length;
  const oemSpend = parts.reduce((a, p) => a + p.oemCost, 0);
  const recommendedSpend = parts.reduce((a, p) => a + p.decidedQty * p.line.unitCost, 0);
  const covered = parts.filter((p) => p.match.quality !== "none").length;
  const coveragePct = parts.length ? Math.round((covered / parts.length) * 100) : 0;
  const meetingMinutesSaved = Math.round((autoStock + autoSkip) * 2);

  const savings = oemSpend - recommendedSpend;
  const headline =
    needsReview === 0
      ? "Nothing needs a meeting."
      : needsReview === 1
        ? "One part needs a human."
        : `${needsReview} parts need a human. The rest can leave the room.`;

  const narrative = [
    `${parts.length} spare-part lines for ${summary.equipmentName}.`,
    `Plant history matches ${coveragePct}% — sister equipment already on the floor.`,
    autoStock
      ? `Buy ${autoStock} obvious ${autoStock === 1 ? "part" : "parts"} without a meeting.`
      : "No automatic buys — stores already covers the easy ones.",
    `Leave ${autoSkip} alone (${alreadyCovered} already on the shelf, the rest are commodity).`,
    `Only ${needsReview} ${needsReview === 1 ? "goes" : "go"} in front of stores, trades, reliability, and purchasing.`,
    savings > 0
      ? `If you take the model as-is, you buy $${Math.round(recommendedSpend).toLocaleString()} of spares instead of the OEM's $${Math.round(oemSpend).toLocaleString()} — $${Math.round(savings).toLocaleString()} not sitting on a shelf.`
      : `Recommended buy is $${Math.round(recommendedSpend).toLocaleString()} versus OEM $${Math.round(oemSpend).toLocaleString()}.`,
    `That is roughly ${meetingMinutesSaved} minutes of a four-team scrub you do not have to do.`,
  ].join(" ");

  const agenda = parts
    .filter((p) => p.action === "pending")
    .sort((a, b) => b.line.unitCost * b.line.oemSuggested - a.line.unitCost * a.line.oemSuggested)
    .map((p) => ({
      partNumber: p.line.partNumber,
      description: p.line.description,
      oemSuggested: p.line.oemSuggested,
      buy: p.incrementalStock,
      unitCost: p.line.unitCost,
    }));

  return {
    headline,
    narrative,
    autoStock,
    autoSkip,
    alreadyCovered,
    needsReview,
    oemSpend,
    recommendedSpend,
    savings,
    coveragePct,
    meetingMinutesSaved,
    agenda,
  };
}

export function applyAllPending(summary: ScrubSummary): ScrubSummary {
  return {
    ...summary,
    parts: summary.parts.map((p) =>
      p.action === "pending" ? applyDecision(p, p.incrementalStock, p.note) : p,
    ),
  };
}

/** Cap agreed quantities so NaN/Infinity or fat-fingered input can't poison the export. */
export const MAX_DECIDED_QTY = 100000;

export function applyDecision(part: ScrubResult, qty: number, note = ""): ScrubResult {
  const rounded = Math.round(qty);
  const decidedQty =
    Number.isFinite(rounded)
      ? Math.max(0, Math.min(MAX_DECIDED_QTY, rounded))
      : rounded > 0
        ? MAX_DECIDED_QTY
        : 0;
  const action: ScrubResult["action"] =
    decidedQty === 0 ? "skipped" : decidedQty === part.incrementalStock ? "accepted" : "adjusted";
  return {
    ...part,
    decidedQty,
    action,
    note,
    annualCarryCost: decidedQty * part.line.unitCost,
    savingsVsOem: part.oemCost - decidedQty * part.line.unitCost,
  };
}

export function exportDecisionCsv(summary: ScrubSummary): string {
  const headers = [
    "Part Number",
    "Description",
    "Manufacturer",
    "System",
    "OEM Suggested",
    "On Hand",
    "Recommended Buy",
    "Agreed Qty",
    "Decision",
    "Status",
    "Min",
    "Max",
    "Reorder Point",
    "Criticality",
    "Confidence",
    "Unit Cost",
    "Agreed Cost",
    "Match",
    "Rationale",
    "Notes",
  ];
  const rows = summary.parts.map((p) =>
    [
      p.line.partNumber,
      p.line.description,
      p.line.manufacturer,
      p.line.machineSystem,
      p.line.oemSuggested,
      p.onHand,
      p.incrementalStock,
      p.decidedQty,
      p.decision,
      p.action,
      p.minStock,
      p.maxStock,
      p.reorderPoint,
      p.criticality,
      Math.round(p.confidence),
      p.line.unitCost,
      p.decidedQty * p.line.unitCost,
      p.match.quality,
      p.rationale,
      p.note,
    ]
      .map((v) => csvSafe(String(v)))
      .join(","),
  );
  return [headers.map((h) => csvSafe(h)).join(","), ...rows].join("\n");
}

export function localAnswer(question: string, part: ScrubResult, summary: ScrubSummary): string {
  const q = question.toLowerCase();
  const similar = summary.parts
    .filter(
      (p) =>
        p.line.manufacturer.toLowerCase() === part.line.manufacturer.toLowerCase() &&
        p.line.partNumber !== part.line.partNumber,
    )
    .slice(0, 3);

  if (/oem|vendor|manufacturer pack/.test(q)) {
    return `The OEM asked for ${part.line.oemSuggested}. That is typical spare-list padding — one (or more) of everything, ignoring that ${part.match.plantPart ? `${part.match.plantPart.sisterAssets} sister machines already share stores` : "we can buy many of these on a short lead"}. Agreed qty is ${part.decidedQty}.`;
  }
  if (/why|rationale|reason/.test(q)) {
    return `${part.rationale}\n\n${part.bullets.join("\n")}`;
  }
  if (/\blead\b|\blt\b|wait/.test(q)) {
    return `Lead time is ${part.line.leadTimeDays} days. Safety stock is ${part.safetyStock} and reorder point is ${part.reorderPoint}. ${part.line.leadTimeDays >= 45 ? "Long lead is why this is not a zero-stock item unless you accept a multi-week outage." : "Short enough that we can lean the shelf."}`;
  }
  if (/history|usage|fail|issue/.test(q)) {
    if (!part.match.plantPart) {
      return "No issues against this part number in 24 months of plant history. Treat the first year as a trial min-max, then let real work orders rewrite it.";
    }
    const used = part.match.plantPart.usage24mo.reduce((a, b) => a + b, 0);
    return `${used} issues in 24 months. Trend is ${part.trend}. ${part.match.plantPart.notes ?? ""}`.trim();
  }
  if (/stock|qty|quantity|how many|keep/.test(q)) {
    return `Buy ${part.decidedQty} now (model said ${part.incrementalStock}). Combined on-hand target is ${part.recommendedStock} with min ${part.minStock} / max ${part.maxStock}.`;
  }
  if (/cost|money|price|save/.test(q)) {
    return `OEM line is $${part.oemCost.toLocaleString()}. Agreed buy is $${(part.decidedQty * part.line.unitCost).toLocaleString()}. Delta vs OEM: $${part.savingsVsOem.toLocaleString()}.`;
  }
  if (/similar|else|other/.test(q) && similar.length) {
    return `Other ${part.line.manufacturer} lines in this BOM: ${similar.map((s) => `${s.line.partNumber} (${s.incrementalStock} buy, ${s.decision.replace("_", " ")})`).join("; ")}.`;
  }

  return [
    part.rationale,
    "",
    ...part.bullets,
    similar.length
      ? `Related in this BOM: ${similar.map((s) => s.line.partNumber).join(", ")}.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
