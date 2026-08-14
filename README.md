# SpareScrub

A spare-parts BOM scrub that people will actually sit through.

When new equipment lands, the OEM sends a spare-parts BOM. Stores, trades, reliability, and purchasing then spend hours walking every line. Most of those lines are obvious. SpareScrub auto-stocks the obvious, skips the noise, and puts only the expensive arguments in the room.

## What it does

1. **Upload** a CSV or Excel BOM (or run the Line 3 weld-cell demo).
2. **Match** each line to plant history — sister equipment, 24 months of stores issues, on-hand min/max, lead time.
3. **Recommend** a buy quantity with min / max / reorder point and a plain-English rationale.
4. **Split the BOM** into auto-stock, skip, and “needs a human.”
5. **Run the meeting** as a card deck (Y to accept, N for none). Ask “why not the OEM qty?” on any part.
6. **Export** the agreed decision.

Demo plant data is Body Shop Lines 1–2 (18 similar robots). Your uploaded BOM is matched against that catalog so the product is usable on day one. Wire it to Maximo / SAP later.

## Run it

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Optional: set `OPENAI_API_KEY` in `.env.local` to let the “Ask why” panel use a live model. Without a key it still answers from the scrub data.

## BOM columns

Only **Part Number** is required. These headers are understood (any mix, any case):

| Field | Examples |
| --- | --- |
| Part Number | `Part Number`, `PN`, `Material` |
| Description | `Description`, `Desc` |
| Manufacturer | `Manufacturer`, `Vendor`, `OEM` |
| Machine / system | `Machine`, `System`, `Equipment` |
| Qty per machine | `Qty Per Machine`, `BOM Qty` |
| Machines in service | `Fleet Size`, `Machines` |
| Unit cost | `Unit Cost`, `Price` |
| Lead time (days) | `Lead Time`, `LT` |
| OEM suggested qty | `OEM Suggested`, `Spare Qty` |
| Category | `Category`, `Type` |

## How the number is chosen

- Project usage from sister-fleet issues, scaled for the new machines and a first-year ramp.
- Safety stock from demand variability and lead time (higher service level for high-criticality parts).
- Subtract what is already on hand — adding four robots to a fleet of 18 should not clone the OEM list.
- Expensive long-lead repairables stay at one plant-wide insurance unit, not a shelf of them.
- Fasteners and other commodities are skipped; they already live in hardware bins.
- Lines land in **needs review** when cost, lead time, missing history, or a big OEM disagreement actually needs a human.

This is a planner with opinions, not a black box.
