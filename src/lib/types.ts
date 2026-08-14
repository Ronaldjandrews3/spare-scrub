export type Decision = "auto_stock" | "auto_skip" | "needs_review";
export type Criticality = "high" | "medium" | "low";
export type Trend = "rising" | "falling" | "stable" | "none";
export type MatchQuality = "exact" | "alias" | "family" | "none";
export type ReviewAction = "pending" | "accepted" | "adjusted" | "skipped";

export type BomLine = {
  partNumber: string;
  description: string;
  manufacturer: string;
  machineSystem: string;
  qtyPerMachine: number;
  machinesInService: number;
  unitCost: number;
  leadTimeDays: number;
  oemSuggested: number;
  category: string;
};

export type PlantPart = {
  partNumber: string;
  aliases: string[];
  description: string;
  manufacturer: string;
  family: string;
  category: string;
  unitCost: number;
  leadTimeDays: number;
  onHand: number;
  min: number;
  max: number;
  sisterAssets: number;
  usage24mo: number[];
  lastIssue?: string;
  notes?: string;
};

export type UsageHit = {
  quality: MatchQuality;
  plantPart?: PlantPart;
  annualUsage: number;
  monthlyUsage: number;
  stdDevMonthly: number;
  trend: Trend;
  similarNote?: string;
};

export type ScrubResult = {
  line: BomLine;
  match: UsageHit;
  installedBaseNew: number;
  installedBasePlant: number;
  annualUsage: number;
  monthlyUsage: number;
  trend: Trend;
  criticality: Criticality;
  recommendedStock: number;
  incrementalStock: number;
  safetyStock: number;
  minStock: number;
  maxStock: number;
  reorderPoint: number;
  onHand: number;
  confidence: number;
  decision: Decision;
  reviewReasons: string[];
  rationale: string;
  bullets: string[];
  annualCarryCost: number;
  oemCost: number;
  savingsVsOem: number;
  action: ReviewAction;
  decidedQty: number;
  note: string;
};

export type ScrubSummary = {
  equipmentName: string;
  sourceName: string;
  parts: ScrubResult[];
  createdAt: string;
};

export type Briefing = {
  headline: string;
  narrative: string;
  autoStock: number;
  autoSkip: number;
  alreadyCovered: number;
  needsReview: number;
  oemSpend: number;
  recommendedSpend: number;
  savings: number;
  coveragePct: number;
  meetingMinutesSaved: number;
  agenda: {
    partNumber: string;
    description: string;
    oemSuggested: number;
    buy: number;
    unitCost: number;
  }[];
};
