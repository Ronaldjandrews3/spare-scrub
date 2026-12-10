# SpareScrub test & code audit — Oct 2026

Runs of `tsc --noEmit`, `eslint .`, `next build`, and 27 runtime smoke checks
(csv/xlsx parsing, engine invariants, export safety) drove this review. Full
findings list below: what this PR fixes, and what is deliberately left as
follow-up work.

## Fixed in this PR

### Parser (`src/lib/parse.ts`)
1. **Header aliases never matched.** `normHeader` rewrites `/` and `_` to
   spaces, but `HEADER_MAP` keyed `machine/system` and `qty/machine` — so
   `Machine/System` (including our own template!) parsed as `Unspecified`.
   Keys normalized; added missing aliases: `Part No.`, `Part #`, `P/N`,
   `Unit Price`, `Lead Time Days`, `Commodity`, `Brand`, `Make/Model`.
2. **Last-column-wins overwrites.** `Part Number,Item` → PN `"1"`;
   `Material` overwrote a real PN. Mapped columns now win-first, and bare
   `Item` no longer maps to partNumber.
3. **SheetJS type coercion corrupted part numbers.** CSV `0012345` → `12345`,
   `1e5` → `100000`. CSV now hands SheetJS *text* only; the workbook path uses
   `raw:false` so formatted text (leading zeros) survives.
4. **Whitespace-only numeric cells** (`"   "`) became `0` — `Number(" ")` is
   `0`. `toNumber` now trims before falling back.
5. **Junk rows became parts.** `Total`, `Subtotal`, `N/A`, `TBD` rows were
   "parts". Filtered.
6. **Only the first workbook sheet was read.** A BOM behind a `ReadMe` sheet
   yielded "No part numbers found". Sheets are now scored by mapped headers.
7. Encoding: UTF-16LE/BE CSV (BOM or NUL sniffing) instead of blind UTF-8;
   explicit RFC-4180 CSV splitting with quote handling, `sep=` directives, and
   `;`/tab sniffing; 20 MB upload guard; qty/cost clamps at `≥1`/`≥0` (a
   `(500)` accounting-negative or negative lead time can't poison the
   engine); category lowercased (was compared case-sensitively against
   `hardware`/`consumable` — `"Consumable"` stocked weld tips 5.5× short).

### Engine (`src/lib/engine.ts` + `format.ts`)
8. **The briefing counted model verdicts, not open work.** After every part
   was accepted, the briefing still said "11 parts need a human" and listed 11
   agenda items. `buildBriefing` now reports `action === "pending"`.
9. **Export wrote the wrong decision:** the `Decision` column exported the
   user `action` (`pending`/`accepted`), losing `auto_stock`/`auto_skip`/
   `needs_review`. Now exports the model decision plus a separate `Status`
   column.
10. **CSV formula injection.** A part number like `=cmd|' /C calc'!A0` or a
    description `+HYPERLINK(...)` would *execute* on open in Excel/Sheets.
    Shared `csvSafe` now quotes and neutralizes `= + - @`/tab-prefixed cells
    in both exports (numbers untouched).
11. **`min > reorder point` for consumables** — the min/max policy was
    internally impossible for a buyer. ROP now never sits below min.
12. **`applyDecision` accepted `NaN`/`Infinity`** — produced `$∞`, `NaN` in
    the UI and export. Decisions clamp to `[0, 100000]` finite ints
    (`MAX_DECIDED_QTY`).
13. **`stdDevMonthly || monthly * 0.4`** treated a legit zero variance as
    missing data, inflating safety stock.
14. Skip rationale now tells the truth for zero-on-hand parts ("Rare demand,
    buy on demand") instead of "Sister equipment already covers this";
    hardware rationale no longer contradicts an `auto_stock` decision.
15. Alias matches were reported as `exact`; the `alias` confidence branch was
    dead. Origins of `confidenceOf` fixed.
16. `localAnswer`: `/\?lt\?b/` matched "defa **lt** " ("What is the default?"
    returned lead times). Now `\\b(?:lt)\\b` + word-bounded `lead`; `similar`
    compares manufacturers case-insensitively.
17. `money()/pct()` no longer print `$NaN`/`$∞`; `−$0.00` sign suppressed.

### API (`src/app/api/ask/route.ts`)
18. Malformed JSON or bodies like `{"question":5,...}` threw 500s
    (`question?.trim` on a number). Validated 400s with explicit errors;
    question length cap (2000).
19. OpenAI call now has a 20 s timeout (`AbortSignal.timeout`), `max_tokens`
    bound, and keeps the local-fallback on failure. (It remains an
    unauthenticated proxy if `OPENAI_API_KEY` is deployed publicly — see
    follow-ups.)

### UI (`src/components/SpareScrubApp.tsx`)
20. **Global Enter hijack.** The review key handler swallowed Enter on the
    *focused button* — pressing Enter on "Stock none" silently accepted the
    card. The handler now ignores focused buttons/links/inputs and modifier
    combos; `Y`/`N` work with Shift/Caps Lock, too.
21. **Clicking the logo (or "New BOM") instantly wiped the meeting** — now
    confirms when decisions are open, plus a `beforeunload` warning while any
    review is pending. All per-BOM state (filter/search/expanded/ask/equip
    name) resets properly, so a second BOM isn't titled like the first.
22. **Abandoned analyzer kept running.** Canceling or starting a new scrub in
    the ~2.3 s animation left the old timer to land you on a BOM you'd left,
    or a null-summary briefing. Timers are cleared + run-ID gated.
23. **Duplicate part numbers corrupted state** — updating one line moved all
    duplicates' decisions; one was never reviewed (queue also excluded every
    duplicate). Parts are now updated/queued by **identity**, with key fixes
    in table/done/agenda list rendering.
24. Stale ask-panel answers landed in the next part's thread — answers now
    attach to the part number they were asked about, so navigation/double-ask
    races can't leak answers across cards; in-flight asks are aborted on
    reset, only one request runs at a time.
25. Reload of the same file after a parse error did nothing (input not
    reset); error messages became useful ("Could not read that file" → the
    thrown message).
26. csv text exports: UTF-8 BOM + charset so Excel keeps accents;
    attached to DOM and revoked asynchronously (Safari cancelled implicit
    downloads); export named per equipment.
27. `xlsx` (~800 kB) no longer in the first-load bundle: dynamic import on
    file-parse/template click.
28. A11y: the upload drop zone (the app's primary action) is keyboard
    operable (`role="button"`, `tabIndex`, Enter/Space) with visible focus
    rings on note/ask/search inputs; `aria-live` on ask answers;
    `aria-label`s on qty/input buttons; `aria-expanded` on "Ask why".
    And qty inputs clamp to `MAX_DECIDED_QTY`.
29. "Vs OEM" hides over-buy as "—": now shows negative savings in rose.
30. The `useEffect` eslint warning is gone (key handlers are `useCallback`),
    lint now passes clean; briefings derive via `useMemo` rather than
    setState-in-effect (react-hooks' rule).

## Verification
- `npx tsc --noEmit` — clean; `npx eslint .` — clean; `next build` — passes.
- 27 runtime checks (in-repo demo data + synthetic BOMs): quoted
  commas/escaped quotes, `sep=;`, leading zeros, `1E5` literal identity,
  whitespace cells, EU `(1.234,56)` and accounting `(500)` numbers, junk-row
  skip, template round-trips Machine/System, UTF-16LE CSV, xlsx sheet
  picking + leading zeros, briefing get-settled flow, ROP≥min across the
  demo BOM, decision clamps, alias quality, zero-usage trend, formula
  injection in both exports, money guards.
- `POST /api/ask` runtime: invalid JSON → 400; `{"question":5}` → 400; valid
  body → 200 with the local answer.

## Known follow-ups (not in this PR)
- **`xlsx@0.18.5`** (last npm release) has known prototype-pollution and ReDoS
  CVEs (CVE-2023-30533, CVE-2024-22363); upgrading needs the SheetJS vendor
  distribution. The 20 MB size cap and dynamic import squeeze risk.
- `/api/ask` is still an unauthenticated proxy with no rate limiting if
  deployed publicly with `OPENAI_API_KEY` — otherwise `source: "local"` and
  no key is sent.
- Fuzzy "family" matching can inherit a different part's history; tighten
  matching thresholds or require manufacturer agreement when `Unknown`.
- No dedup/aggregation for the same PN on multiple lines (agrees with the
  engine: multiple parents each see the full on-hand → double recommend).
- Plant data errors (`3HAC…` labeled FANUC, `Q10.0-2.0` as Bussmann) an
  meeting/decks copy and demo files; also `annualCarryCost` field is actually
  the one-time buy cost, not an annualized holding cost (name/code/doc).
- Bullet strings use the plant catalog's on-hand min/max on matched cards
  (counts "already on shelf" not the computed min/max).

## Test tooling note
Vitest (`npm test`) and `tsc --noEmit` (`npm run typecheck`) are now configured in `package.json` and enforced by `.github/workflows/ci.yml`, running 22 unit and `/api/ask` API route tests covering parser edge cases, CSV formula neutralization, engine invariants, and offline deterministic Q&A fallback.

## Post-audit polish resolved
- Fixed `csvSafe` extra-quote bug when neutralizing formula-prefixed cells (`"'=..."`), fixed UTF-8 BOM literal escaping in `downloadText`, and aligned header export filenames via `exportName(summary)`.
- Fixed `HEADER_MAP` slash-normalized keys (`"p no"`, `"make model"`).
- Fixed `localAnswer` branch ordering so `"Why not the OEM qty?"` routes to the OEM-specific answer instead of being shadowed by `/why/`.
- Replaced legacy placeholder part numbers (`3HAC047202-001` → `A97L-0218-0418` FANUC J1 gearbox; `Q10.0-2.0` → `LP-CC-10` Bussmann Class CC 10A fuse).
- Removed Google Fonts network dependency so `npm run build` succeeds 100% offline.

