import { describe, expect, it } from "vitest";
import { compact, csvSafe, decisionLabel, money, partsPhrase, pct } from "./format";

describe("format helpers", () => {
  it("formats currency values and guards non-finite inputs", () => {
    expect(money(4820)).toBe("$4,820");
    expect(money(6.4)).toBe("$6.40");
    expect(money(-2500)).toBe("−$2,500");
    expect(money(-0.004)).toBe("$0.00");
    expect(money(NaN)).toBe("—");
    expect(money(Infinity)).toBe("—");
  });

  it("formats compact numbers, percentages, and pluralized part phrases", () => {
    expect(compact(1234.56)).toBe("1,234.6");
    expect(compact(NaN)).toBe("—");
    expect(pct(79.6)).toBe("80%");
    expect(pct(Infinity)).toBe("—");
    expect(partsPhrase(1)).toBe("1 part");
    expect(partsPhrase(4)).toBe("4 parts");
    expect(partsPhrase(1, "line")).toBe("1 line");
    expect(partsPhrase(40, "line")).toBe("40 lines");
  });

  it("quotes CSV cells and neutralizes spreadsheet formula injection cleanly", () => {
    expect(csvSafe("A06B-0265-B100")).toBe('"A06B-0265-B100"');
    expect(csvSafe('Filter 1/2"')).toBe('"Filter 1/2"""');
    expect(csvSafe("=cmd|' /C calc'!A0")).toBe('"\'=cmd|\' /C calc\'!A0"');
    expect(csvSafe("+HYPERLINK(\"http://evil\")")).toBe('"\'+HYPERLINK(""http://evil"")"');
    expect(csvSafe("@SUM(A1:A5)")).toBe('"\'@SUM(A1:A5)"');
    expect(csvSafe("-cmd")).toBe('"\'-cmd"');
    expect(csvSafe("\t=1+1")).toBe('"\'\t=1+1"');
    // Negative numbers remain unprefixed so spreadsheets keep them numeric
    expect(csvSafe("-42.5")).toBe('"-42.5"');
  });

  it("maps engine decisions and user actions to readable labels", () => {
    expect(decisionLabel("auto_stock")).toBe("Buy");
    expect(decisionLabel("auto_skip")).toBe("On shelf");
    expect(decisionLabel("needs_review")).toBe("Needs review");
    expect(decisionLabel("accepted")).toBe("Accepted");
    expect(decisionLabel("adjusted")).toBe("Adjusted");
    expect(decisionLabel("skipped")).toBe("No stock");
    expect(decisionLabel("pending")).toBe("Pending");
  });
});
