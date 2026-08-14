export function money(n: number): string {
  const abs = Math.abs(n);
  const formatted =
    abs >= 1000
      ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(abs)
      : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(abs);
  return n < 0 ? `−${formatted}` : formatted;
}

export function compact(n: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(n);
}

export function pct(n: number): string {
  return `${Math.round(n)}%`;
}

export function partsPhrase(n: number, word = "part"): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function decisionLabel(d: string): string {
  if (d === "auto_stock") return "Buy";
  if (d === "auto_skip") return "On shelf";
  if (d === "needs_review") return "Needs review";
  if (d === "accepted") return "Accepted";
  if (d === "adjusted") return "Adjusted";
  if (d === "skipped") return "No stock";
  if (d === "pending") return "Pending";
  return d;
}
