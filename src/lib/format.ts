const NON_FINITE = "—";

export function money(n: number): string {
  if (!Number.isFinite(n)) return NON_FINITE;
  const abs = Math.abs(n);
  const formatted =
    abs >= 1000
      ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(abs)
      : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(abs);
  // "-0.004" still prints as $0.00 — don't decorate a visually zero amount.
  return n < 0 && formatted !== "$0.00" ? `−${formatted}` : formatted;
}

export function compact(n: number): string {
  if (!Number.isFinite(n)) return NON_FINITE;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(n);
}

export function pct(n: number): string {
  if (!Number.isFinite(n)) return NON_FINITE;
  return `${Math.round(n)}%`;
}

export function partsPhrase(n: number, word = "part"): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * Quote a CSV cell and neutralize spreadsheet formulas: in Excel/Sheets a value
 * starting with `= + - @` or a tab/CR runs as a formula when the file is
 * opened. Only string-ish cells get the guard — numbers (including negatives,
 * decimals, and scientific notation) are passed through untouched so they stay
 * right-alignable and summable.
 */
export function csvSafe(value: string): string {
  const escaped = `"${value.replace(/"/g, '""')}"`;
  if (/^\s*(?:[=+@]|[-](?![\d.\s])|\t|\r)/.test(value)) {
    return `"'"${escaped.slice(1)}`;
  }
  return escaped;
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
