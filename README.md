# SpareScrub

[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs)](https://nextjs.org)
[![React 19](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react)](https://react.dev)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178c6?style=flat-square&logo=typescript)](https://www.typescriptlang.org)
[![Unit & API Tests](https://img.shields.io/badge/Vitest-29%20passed-16a34a?style=flat-square&logo=vitest)](#verification--testing)
[![AI + Deterministic](https://img.shields.io/badge/AI%20%2B%20Deterministic-Works%20Offline%20%2F%20Zero%20API%20Key-c45c26?style=flat-square)](#instant-offline-demo-mode)

**AI + deterministic spare-parts BOM scrubber for manufacturing capital launches.** Replaces 3-hour, four-team line-by-line spare-parts review meetings by matching OEM spare lists against sister-fleet maintenance history, auto-deciding the obvious items, and isolating only the high-cost, long-lead, or unknown parts that genuinely require human judgment.

---

## Engineering Problem Solved

Whenever new automated equipment lands on a plant floor (such as a robotic weld cell), the OEM ships an inflated spare-parts BOM recommending spares for nearly every motor, sensor, valve, and fastener on the cell—ignoring what is already stocked for sister assets on adjacent lines. Stores, skilled trades, reliability engineering, and purchasing then spend hours debating low-value fasteners and already-covered parts instead of focusing on true downtime risks.

**SpareScrub** turns that meeting into a focused 10-minute review:
- **Matches** uploaded CSV/Excel OEM BOMs against plant part numbers, aliases, and component families (24 months of sister-fleet stores issues + on-hand min/max).
- **Computes** risk-weighted stocking quantities (`min`, `max`, `safety stock`, `reorder point`, and incremental buy) scaled to fleet growth and lead-time demand variability.
- **Triages** every line into `Auto-Stock`, `Auto-Skip`, or `Needs Review`—putting only the real economic/uptime trade-offs into a keyboard-driven card deck (`Y` accept, `N` none, `←/→` navigate).
- **Explains** every recommendation via an interactive **"Ask why?"** endpoint (`/api/ask`) that works **100% offline with zero OpenAI API key** using a deterministic engineering planner, and seamlessly upgrades to OpenAI (`gpt-4o-mini`) when `OPENAI_API_KEY` is provided.

---

## Architecture

```mermaid
flowchart LR
    Upload["CSV / Multi-Sheet XLSX Upload or Demo BOM"] --> Parse["Robust Parser (RFC-4180, UTF-16, Lazy SheetJS)"]
    Parse --> Engine["Deterministic Scrub Engine (src/lib/engine.ts)"]
    Catalog["Synthetic Plant Catalog (18 Sister Robots · 24-Mo History)"] --> Engine

    Engine --> Triage["3-Way Triage: Auto-Stock / Auto-Skip / Needs Review"]
    Triage --> Briefing["Executive Briefing & Cost Delta"]
    Briefing --> Delay["Lead time scenario · read-only model comparison"]
    Delay --> Compare["Separate planning CSV"]
    Triage --> Deck["Keyboard Review Deck (Y / N / Qty Override)"]
    Triage --> Export["Formula-Safe CSV Export (UTF-8 BOM)"]

    Deck --> AskAPI["POST /api/ask (Input Validation + Fallback)"]
    AskAPI -- "OPENAI_API_KEY unset or error" --> Local["Deterministic Local Planner (source: local)"]
    AskAPI -- "OPENAI_API_KEY set" --> OpenAI["OpenAI gpt-4o-mini (source: openai · 20s timeout)"]
```

---

## Verified Engineering Capabilities & Demo Results

Running the shipped **Line 3 Robotic Weld Cell** synthetic dataset (`4 × FANUC R-2000iD` robots, **40 OEM BOM lines**) against the preloaded **Body Shop · Lines 1–2** catalog (**32 plant parts**, **18 sister robots**, **24 months** of issue history):

| Verified Metric | Line 3 Demo Result |
| --- | --- |
| **OEM BOM Lines Scrubbed** | 40 parts (`OEM_Spare_BOM_Line3_WeldCell.xlsx`) |
| **Plant History Match Coverage** | **80%** (exact, alias, and family matching) |
| **Triage Split** | **2** auto-stock · **27** auto-skip (already covered / commodity) · **11** needs human review |
| **OEM Ask vs. Recommended Buy** | **$166,171** OEM ask → **$46,554** recommended buy |
| **Avoided Excess Inventory** | **$119,617** (72% spend reduction) + **~58 min** of four-team review avoided |

### Hardened Industrial Ingestion & Safety Guards
- **Zero-corruption part numbers:** CSV is parsed directly with a strict RFC-4180 splitter (supporting `sep=`, `;`, tab, UTF-16LE/BE BOMs) and Excel uses `raw: false`, preserving leading zeros (`0012345`) and scientific-looking IDs (`1E5`).
- **Multi-sheet Excel picking & dirty-number tolerance:** Automatically selects the BOM tab over `ReadMe` cover sheets, handles `$`/`€`/`£`/`¥`, US (`1,234.56`) and EU (`1.234,56`) decimals, accounting negatives `(500)`, blank numeric cells, and drops junk `Total`/`Subtotal`/`N/A`/`TBD` rows.
- **Inventory math invariants:** Enforces `reorderPoint >= minStock` across all parts, caps manual quantity overrides at `[0, 100000]`, separates model `Decision` from user `Status` in exports, and neutralizes CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) via `csvSafe()`.
- **Offline-first build & runtime:** Uses locally hosted Inter and DM Mono fonts and lazy-loads `xlsx` only on file upload/template download.

---

## Quick Start (3 Steps)

Requires **Node.js 20+**.

```bash
git clone https://github.com/Ronaldjandrews3/spare-scrub.git
cd spare-scrub
npm install && npm run dev
```

Open [http://localhost:3000](http://localhost:3000). **No API key or database setup required.**

*(Optional)* To enable live LLM responses in the **"Ask why"** panel, copy `.env.example` to `.env.local` and set `OPENAI_API_KEY`. Without it, `/api/ask` automatically serves grounded answers from the deterministic local planner.

---

## Instant Offline Demo Mode

1. **Launch `npm run dev`** and open `http://localhost:3000`.
2. **Click `Run the Line 3 scrub`** on the preloaded demo card (or click **Download a template** to test drag-and-drop CSV/Excel upload).
3. **Review the Briefing** — See the **$166,171 → $46,554** spend delta and the 11-part prioritized meeting agenda.
4. **Step through the Review Deck** — Use `Y` / `N` / `←` / `→`, inspect the 24-month usage sparkline, and click **"Ask why?"** (`Why this qty?`, `Why not the OEM qty?`, `What does history say?`, or type your own question) to watch the **Local planner** answer immediately with zero API key.
5. **Export CSV** — Download a UTF-8 BOM, formula-safe decision register ready for stores/ERP import (Maximo, SAP, etc.).

---

## Demo a supplier delay

On the **Briefing** screen, expand **What if suppliers run late?** The synthetic Line 3 example starts at a modeled buy of **$46,554**.

1. Keep **All manufacturers** and **30** extra days. Enter **50,000** as the illustrative USD budget. The buy rises to **$50,124**, or **$124 over budget**.
2. Open **Model inputs** on the teach pendant. Its target rises from one to two while stores holds one. That explains **$2,850** of the **$3,570** increase. The robot cable accounts for the other **$720**.
3. Select **Gems**. The full BOM returns to **$46,554**, but the flow switch now needs review. A change in lead time can trigger a new decision even when the cost stays flat.
4. Choose **Export scenario CSV** to compare all BOM lines, including unchanged items. The standard **Export** still contains the meeting decisions.

The comparison reruns the same stocking and triage rules with a fixed number of days added to the selected manufacturer's quoted lead times. It uses original model quantities on both sides, ignoring meeting overrides. Extended costs round to cents per line. Missing or zero prices on proposed buys suppress the budget verdict. The budget is a comparison only and never changes a stocking recommendation.

---

## Supported BOM Columns

Only **Part Number** is required. Headers are matched case-insensitively with flexible aliases:

| Field | Accepted Header Examples |
| --- | --- |
| **Part Number** *(required)* | `Part Number`, `PN`, `P/N`, `P/No`, `Part No.`, `Part #`, `Material` |
| **Description** | `Description`, `Desc`, `Part Description`, `Name` |
| **Manufacturer** | `Manufacturer`, `Mfr`, `Vendor`, `Supplier`, `OEM`, `Brand`, `Make/Model` |
| **Machine / System** | `Machine/System`, `Machine`, `System`, `Equipment`, `Asset` |
| **Qty per Machine** | `Qty Per Machine`, `Qty/Machine`, `BOM Qty`, `Qty` |
| **Machines in Service** | `Machines in Service`, `Fleet Size`, `Machines`, `Fleet` |
| **Unit Cost** | `Unit Cost`, `Unit Price`, `Cost`, `Price` |
| **Lead Time (Days)** | `Lead Time (Days)`, `Lead Time Days`, `Lead Time`, `LT`, `LT Days` |
| **OEM Suggested Qty** | `OEM Suggested`, `OEM Qty`, `Recommended Qty`, `Spare Qty` |
| **Category** | `Category`, `Type`, `Commodity` |

---

## Verification & Testing

- **29 Vitest unit & API route tests** across **5 test files** (`npm test`):
  - `src/lib/lead-time.test.ts` — cost and triage deltas, manufacturer scope, repeated parts, read-only decisions, invalid inputs, price gaps and scenario exports.
  - `src/lib/format.test.ts` — currency/percent guards, CSV formula-injection neutralization (`csvSafe`), label mapping.
  - `src/lib/parse.test.ts` — 40-line template round-trip, leading-zero/`1E5` preservation, `sep=;` & EU/accounting numbers, junk-row filtering, UTF-16LE decoding, multi-sheet XLSX picking, 20 MB cap.
  - `src/lib/engine.test.ts` — 40-line demo BOM invariants (`ROP >= min`), catalog alignment, exact/alias/family matching, open-work briefing lifecycle, `applyDecision` finite clamps, CSV export columns, deterministic `localAnswer` branches.
  - `src/app/api/ask/route.test.ts` — HTTP `400` validation guards (malformed JSON, invalid/oversized questions, malformed payloads) and HTTP `200` offline fallback verification (`source: "local"`) with `OPENAI_API_KEY` unset.
- **GitHub Actions CI** (`.github/workflows/ci.yml`) runs ESLint, TypeScript `tsc --noEmit`, Vitest, and production `next build` on every push and pull request.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js dev server on `http://localhost:3000` |
| `npm run build` | Compile production bundle (100% offline-capable) |
| `npm run start` | Serve production build |
| `npm test` | Run all 29 Vitest unit & API route tests |
| `npm run typecheck` | Run strict `tsc --noEmit` check |
| `npm run lint` | Run ESLint |

---

## Project Layout

```text
src/
  app/
    layout.tsx                  Offline-safe root layout & editorial typography
    page.tsx                    App entry page
    api/ask/route.ts            Validated Q&A route (local deterministic fallback + optional OpenAI)
    api/ask/route.test.ts       API route tests (400 guards + zero-key local fallback)
  components/
    LeadTimeScenario.tsx        Manufacturer delay and budget comparison
    SpareScrubApp.tsx           Welcome, Analyzer, Briefing, Review Deck, Table & Done views
  lib/
    demo-bom.ts                 40-line synthetic FANUC R-2000iD robotic weld-cell OEM BOM
    plant.ts                    32-part synthetic Body Shop Lines 1–2 plant catalog (24-mo history)
    lead-time.ts                Compare model decisions and export delay scenarios
    engine.ts                   Matching, safety-stock/ROP math, triage, briefing & local Q&A
    parse.ts                    RFC-4180 CSV + multi-sheet Excel parser & template exporter
    format.ts                   Currency/number formatting & formula-safe CSV quoting
    types.ts                    Shared domain types
```
