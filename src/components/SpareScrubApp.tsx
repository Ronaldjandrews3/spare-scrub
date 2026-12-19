"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Keyboard,
  MessageCircle,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import LeadTimeScenario from "./LeadTimeScenario";
import { demoBom, DEMO_EQUIPMENT } from "@/lib/demo-bom";
import {
  applyAllPending,
  applyDecision,
  buildBriefing,
  exportDecisionCsv,
  localAnswer,
  MAX_DECIDED_QTY,
  scrubBom,
} from "@/lib/engine";
import { decisionLabel, money, partsPhrase } from "@/lib/format";
import { PLANT_NAME } from "@/lib/plant";
import type { Briefing, ScrubResult, ScrubSummary } from "@/lib/types";

type Stage = "welcome" | "analyzing" | "briefing" | "review" | "table" | "done";

const ANALYZE_STEPS = [
  "Reading the OEM spare-parts BOM",
  "Matching plant part numbers",
  "Pulling 24 months of stores issues",
  "Checking sister equipment on Lines 1–2",
  "Scoring criticality and lead-time risk",
  "Drafting the meeting list",
];

function downloadText(filename: string, text: string, mime = "text/csv;charset=utf-8") {
  // A UTF-8 BOM keeps Excel reading accents correctly; without it they get mangled.
  const payload = mime.startsWith("text/csv") ? "\ufeff" + text : text;
  const blob = new Blob([payload], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari can cancel the download if the object URL is revoked synchronously.
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function exportName(summary: ScrubSummary): string {
  const slug = summary.equipmentName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `spare-scrub-${slug}.csv` : "spare-scrub-decision.csv";
}

function Spark({ values, className = "" }: { values: number[]; className?: string }) {
  if (!values.length) return null;
  const max = Math.max(...values, 1);
  const w = 160;
  const h = 36;
  const d = values
    .map((v, i) => {
      const x = (i / Math.max(values.length - 1, 1)) * w;
      const y = h - (v / max) * (h - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function Pill({
  children,
  tone = "default",
}: {
  children: React.ReactNode;
  tone?: "default" | "copper" | "sage" | "rose" | "gold" | "navy";
}) {
  const tones = {
    default: "bg-paper-2 text-muted",
    copper: "bg-copper/12 text-copper-2",
    sage: "bg-sage/12 text-sage",
    rose: "bg-rose/10 text-rose",
    gold: "bg-gold/12 text-gold",
    navy: "bg-navy text-paper",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-wide ${tones[tone]}`}>
      {children}
    </span>
  );
}

export default function SpareScrubApp() {
  const [stage, setStage] = useState<Stage>("welcome");
  const [summary, setSummary] = useState<ScrubSummary | null>(null);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [askOpen, setAskOpen] = useState(false);
  const [askInput, setAskInput] = useState("");
  const [askThread, setAskThread] = useState<{ pn: string; q: string; a: string; source: "local" | "openai" }[]>([]);
  const [askBusy, setAskBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [analyzeStep, setAnalyzeStep] = useState(0);
  const [filter, setFilter] = useState<"all" | "review" | "stock" | "skip">("all");
  const [query, setQuery] = useState("");
  const [fleet, setFleet] = useState(4);
  const [equipName, setEquipName] = useState("");
  const [expanded, setExpanded] = useState<ScrubResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const analyzeTimer = useRef<number | null>(null);
  const stageTimer = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const askAbort = useRef<AbortController | null>(null);

  const reviewQueue = useMemo(
    () => summary?.parts.filter((p) => p.decision === "needs_review") ?? [],
    [summary],
  );
  const current = reviewQueue[reviewIndex] ?? null;
  const pendingCount = reviewQueue.filter((p) => p.action === "pending").length;
  const briefing = useMemo(() => (summary ? buildBriefing(summary) : null), [summary]);
  // Tagged by part number so a late "Ask why" answer for a previous card can
  // never bleed into the card on screen.
  const currentAskThread = useMemo(
    () => (current ? askThread.filter((t) => t.pn === current.line.partNumber) : []),
    [askThread, current],
  );

  const clearTimers = useCallback(() => {
    if (analyzeTimer.current) window.clearInterval(analyzeTimer.current);
    if (stageTimer.current) window.clearTimeout(stageTimer.current);
    analyzeTimer.current = null;
    stageTimer.current = null;
  }, []);

  const reset = useCallback(() => {
    clearTimers();
    runIdRef.current += 1;
    askAbort.current?.abort();
    askAbort.current = null;
    setStage("welcome");
    setSummary(null);
    setReviewIndex(0);
    setAnalyzeStep(0);
    setFilter("all");
    setQuery("");
    setExpanded(null);
    setAskOpen(false);
    setAskThread([]);
    setError("");
    setEquipName("");
  }, [clearTimers]);

  const runScrub = useCallback(
    (lines: typeof demoBom, equipment: string, source: string) => {
      clearTimers();
      const runId = ++runIdRef.current;
      // Scrub synchronously BEFORE leaving the welcome screen: if the engine
      // throws on bad data, the error stays visible instead of stranding the
      // user on an "Analyzing…" screen that can never finish.
      let result: ScrubSummary;
      try {
        result = scrubBom(lines, equipment, source);
      } catch (err) {
        setError(err instanceof Error && err.message ? err.message : "Could not process that BOM.");
        return;
      }
      setError("");
      setStage("analyzing");
      setAnalyzeStep(0);
      let i = 0;
      analyzeTimer.current = window.setInterval(() => {
        if (runIdRef.current !== runId) {
          if (analyzeTimer.current) window.clearInterval(analyzeTimer.current);
          analyzeTimer.current = null;
          return;
        }
        i += 1;
        setAnalyzeStep(i);
        if (i >= ANALYZE_STEPS.length) {
          if (analyzeTimer.current) window.clearInterval(analyzeTimer.current);
          analyzeTimer.current = null;
          setSummary(result);
          setReviewIndex(0);
          setAskThread([]);
          stageTimer.current = window.setTimeout(() => {
            if (runIdRef.current === runId) setStage("briefing");
          }, 380);
        }
      }, 380);
    },
    [clearTimers],
  );

  useEffect(() => {
    return () => {
      if (analyzeTimer.current) window.clearInterval(analyzeTimer.current);
      if (stageTimer.current) window.clearTimeout(stageTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!pendingCount) return;
    // Losing a mid-meeting scrub to a stray refresh is expensive enough to warn.
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingCount]);

  // Parts are matched by identity, not part number: a BOM can legitimately list
  // the same part on two lines, and deciding one must not move the other.
  const updatePart = useCallback((target: ScrubResult, next: ScrubResult) => {
    setSummary((prev) => {
      if (!prev) return prev;
      return { ...prev, parts: prev.parts.map((p) => (p === target ? next : p)) };
    });
  }, []);

  async function onFiles(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    try {
      // Parse xlsx lazily: keep the ~800 kB parser out of the initial bundle.
      const { parseBomFile } = await import("@/lib/parse");
      const lines = await parseBomFile(file, fleet);
      if (!lines.length) {
        setError("No part numbers found. Use a header row with Part Number.");
        return;
      }
      const name = equipName.trim() || file.name.replace(/\.[^.]+$/, "");
      runScrub(lines, name, file.name);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Could not read that file. Try CSV or Excel.");
    }
  }

  const jumpAfter = useCallback(
    (target: ScrubResult) => {
      setAskOpen(false);
      const remaining = reviewQueue.filter((p) => p !== target && p.action === "pending");
      if (!remaining.length) {
        setReviewIndex(0);
        setStage("done");
        return;
      }
      const nextIdx = reviewQueue.findIndex((p) => p === remaining[0]);
      setReviewIndex(nextIdx >= 0 ? nextIdx : 0);
    },
    [reviewQueue],
  );

  const acceptCurrent = useCallback(
    (qty?: number) => {
      if (!current) return;
      const next = applyDecision(current, qty ?? current.decidedQty, current.note);
      updatePart(current, next);
      jumpAfter(current);
    },
    [current, jumpAfter, updatePart],
  );

  const skipCurrent = useCallback(() => {
    if (!current) return;
    updatePart(current, applyDecision(current, 0, current.note));
    jumpAfter(current);
  }, [current, jumpAfter, updatePart]);

  function acceptAllPending() {
    if (!summary) return;
    setSummary(applyAllPending(summary));
    setStage("done");
  }

  useEffect(() => {
    if (stage !== "review") return;
    function onKey(e: KeyboardEvent) {
      // Don't swallow modifier combos (browser shortcuts) or key presses that
      // belong to a focused control — Enter on a focused button must still
      // activate the button, not accept the card.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        tag === "BUTTON" ||
        target?.closest?.("button, a, select, textarea, input, [role='button']")
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "y" || e.key === "Enter") {
        e.preventDefault();
        acceptCurrent();
      } else if (key === "n") {
        e.preventDefault();
        skipCurrent();
      } else if (e.key === "ArrowRight" || key === "j") {
        e.preventDefault();
        setReviewIndex((i) => Math.max(0, Math.min(reviewQueue.length - 1, i + 1)));
      } else if (e.key === "ArrowLeft" || key === "k") {
        e.preventDefault();
        setReviewIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "?") {
        setAskOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, acceptCurrent, skipCurrent, reviewQueue.length]);

  async function ask(part: ScrubResult, question: string) {
    const q = question.trim();
    if (!q || !summary || askBusy) return;
    setAskBusy(true);
    setAskInput("");
    const controller = new AbortController();
    askAbort.current = controller;
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, part, summary }),
        signal: controller.signal,
      });
      const data = (await res.json()) as { answer?: string; source?: "local" | "openai" };
      const source: "local" | "openai" = res.ok && data.source === "openai" ? "openai" : "local";
      setAskThread((t) => [
        ...t,
        { pn: part.line.partNumber, q, a: data.answer || localAnswer(q, part, summary), source },
      ]);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setAskThread((t) => [...t, { pn: part.line.partNumber, q, a: localAnswer(q, part, summary), source: "local" }]);
      }
    } finally {
      if (askAbort.current === controller) askAbort.current = null;
      setAskBusy(false);
    }
  }

  const filtered = useMemo(() => {
    if (!summary) return [];
    return summary.parts.filter((p) => {
      if (filter === "review" && p.decision !== "needs_review") return false;
      if (filter === "stock" && p.decision !== "auto_stock") return false;
      if (filter === "skip" && p.decision !== "auto_skip") return false;
      if (query) {
        const hay = `${p.line.partNumber} ${p.line.description} ${p.line.manufacturer}`.toLowerCase();
        if (!hay.includes(query.toLowerCase())) return false;
      }
      return true;
    });
  }, [summary, filter, query]);

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-line/70 bg-paper/80 px-3 py-3 backdrop-blur-md sm:px-5">
        <button
          type="button"
          className="flex items-center gap-3 text-left"
          onClick={() => {
            if (summary && pendingCount > 0 && !window.confirm("Discard this scrub? Any open decisions will be lost.")) {
              return;
            }
            reset();
          }}
        >
          <span className="grid h-8 w-8 place-items-center rounded-md bg-navy text-[11px] font-semibold tracking-wider text-paper">
            SS
          </span>
          <span>
            <span className="serif block text-[17px] leading-none font-medium tracking-tight">SpareScrub</span>
            <span className="text-[11px] tracking-wide text-muted">
              {summary ? summary.equipmentName : PLANT_NAME}
            </span>
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-1 text-[12px] text-muted sm:gap-2">
          {summary && stage !== "welcome" && stage !== "analyzing" && (
            <>
              {(
                [
                  ["briefing", "Briefing"],
                  ["review", `Review${pendingCount ? ` (${pendingCount})` : ""}`],
                  ["table", "All parts"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`rounded-full px-3 py-1.5 ${stage === id ? "bg-navy text-paper" : "hover:bg-paper-2"}`}
                  onClick={() => setStage(id)}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full bg-navy px-3 py-1.5 text-paper"
                onClick={() => downloadText(exportName(summary), exportDecisionCsv(summary))}
              >
                <Download size={13} /> Export
              </button>
            </>
          )}
        </div>
      </header>

      {stage === "welcome" && (
        <Welcome
          dragOver={dragOver}
          setDragOver={setDragOver}
          error={error}
          fileRef={fileRef}
          fleet={fleet}
          setFleet={setFleet}
          equipName={equipName}
          setEquipName={setEquipName}
          onFiles={onFiles}
          onDemo={() => runScrub(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName)}
          onTemplate={() => {
            void (async () => {
              const { bomToCsv } = await import("@/lib/parse");
              downloadText("spare-scrub-template.csv", bomToCsv(demoBom));
            })();
          }}
        />
      )}

      {stage === "analyzing" && <Analyzer step={analyzeStep} />}

      {stage === "briefing" && summary && briefing && (
        <BriefingView
          summary={summary}
          briefing={briefing}
          onReview={() => {
            const firstPending = reviewQueue.findIndex((p) => p.action === "pending");
            setReviewIndex(firstPending >= 0 ? firstPending : 0);
            setStage(reviewQueue.length ? "review" : "done");
          }}
          onTable={() => setStage("table")}
          onJump={(pn) => {
            const idx = reviewQueue.findIndex((p) => p.line.partNumber === pn && p.action === "pending");
            if (idx >= 0) {
              setReviewIndex(idx);
              setStage("review");
            }
          }}
          onAcceptAll={pendingCount ? acceptAllPending : undefined}
        />
      )}

      {stage === "review" && summary && current && (
        <ReviewView
          summary={summary}
          current={current}
          index={reviewIndex}
          total={reviewQueue.length}
          pendingCount={pendingCount}
          askOpen={askOpen}
          askInput={askInput}
          askThread={currentAskThread}
          askBusy={askBusy}
          setAskOpen={setAskOpen}
          setAskInput={setAskInput}
          onAsk={(q) => ask(current, q || askInput)}
          onQty={(qty) => updatePart(current, applyDecision(current, qty, current.note))}
          onNote={(note) => updatePart(current, { ...current, note })}
          onAccept={() => acceptCurrent()}
          onSkip={skipCurrent}
          onPrev={() => setReviewIndex((i) => Math.max(0, i - 1))}
          onNext={() => setReviewIndex((i) => Math.min(reviewQueue.length - 1, i + 1))}
        />
      )}

      {stage === "review" && summary && !current && (
        <div className="mx-auto flex max-w-lg flex-1 flex-col items-center justify-center px-6 py-20 text-center">
          <p className="serif text-3xl">No review items</p>
          <p className="mt-3 text-muted">The model auto-handled this BOM. Export and you are done.</p>
          <button
            type="button"
            className="mt-8 rounded-full bg-navy px-5 py-2.5 text-sm text-paper"
            onClick={() => setStage("done")}
          >
            Finish
          </button>
        </div>
      )}

      {stage === "table" && summary && briefing && (
        <TableView
          summary={summary}
          briefing={briefing}
          filter={filter}
          setFilter={setFilter}
          query={query}
          setQuery={setQuery}
          filtered={filtered}
          expanded={expanded}
          setExpanded={setExpanded}
          onQty={(part, qty) => updatePart(part, applyDecision(part, qty, part.note))}
          onReviewPart={(part) => {
            const idx = reviewQueue.findIndex((p) => p === part);
            if (idx >= 0) {
              setReviewIndex(idx);
              setStage("review");
            } else {
              setExpanded(part);
            }
          }}
        />
      )}

      {stage === "done" && summary && briefing && (
        <DoneView
          summary={summary}
          briefing={briefing}
          onExport={() => downloadText(exportName(summary), exportDecisionCsv(summary))}
          onReset={reset}
          onReview={() => setStage("review")}
          pendingCount={pendingCount}
        />
      )}
    </div>
  );
}

function Welcome({
  dragOver,
  setDragOver,
  error,
  fileRef,
  fleet,
  setFleet,
  equipName,
  setEquipName,
  onFiles,
  onDemo,
  onTemplate,
}: {
  dragOver: boolean;
  setDragOver: (v: boolean) => void;
  error: string;
  fileRef: React.RefObject<HTMLInputElement | null>;
  fleet: number;
  setFleet: (n: number) => void;
  equipName: string;
  setEquipName: (s: string) => void;
  onFiles: (files: FileList | null) => void;
  onDemo: () => void;
  onTemplate: () => void;
}) {
  return (
    <main className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 pb-20 pt-12">
      <p className="text-[12px] font-medium tracking-[0.18em] text-copper uppercase">For stores, trades, reliability, purchasing</p>
      <h1 className="serif mt-4 max-w-3xl text-[52px] leading-[1.05] font-medium tracking-tight text-ink sm:text-[64px]">
        Stop scrubbing spare parts line by line.
      </h1>
      <p className="mt-6 max-w-2xl text-[17px] leading-relaxed text-muted">
        Drop the OEM BOM. SpareScrub reads plant usage, sister equipment, and lead times, then
        auto-stocks the obvious, skips the noise, and puts only the expensive arguments in the room.
      </p>

      <ol className="mt-10 grid gap-3 sm:grid-cols-3">
        {[
          ["1", "Drop the BOM", "CSV or Excel. Part number is enough."],
          ["2", "We match history", "Sister machines, 24 months of issues, what’s already on the shelf."],
          ["3", "You decide the rest", "Only the expensive, long-lead, or unknown parts make the agenda."],
        ].map(([n, t, d]) => (
          <li key={n} className="rounded-2xl bg-white/55 px-4 py-4">
            <p className="text-[11px] tracking-wide text-copper uppercase">Step {n}</p>
            <p className="mt-1 font-medium">{t}</p>
            <p className="mt-1 text-sm text-muted">{d}</p>
          </li>
        ))}
      </ol>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1.5 block text-[11px] tracking-wide text-muted uppercase">Equipment name</span>
              <input
                value={equipName}
                onChange={(e) => setEquipName(e.target.value)}
                placeholder="Line 3 weld cell"
                className="w-full rounded-2xl border border-line bg-white/70 px-3 py-2.5 text-sm outline-none focus:border-copper"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1.5 block text-[11px] tracking-wide text-muted uppercase">Machines on this BOM</span>
              <input
                type="number"
                min={1}
                value={fleet}
                onChange={(e) => setFleet(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-2xl border border-line bg-white/70 px-3 py-2.5 text-sm outline-none focus:border-copper"
              />
            </label>
          </div>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              onFiles(e.dataTransfer.files);
            }}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
            aria-label="Upload a spare-parts BOM"
            title="Drop the OEM BOM here"
            className={`group relative cursor-pointer overflow-hidden rounded-3xl border border-dashed px-8 py-12 transition ${
              dragOver ? "border-copper bg-copper/8" : "border-line bg-white/50 hover:border-copper/50 hover:bg-white/80"
            }`}
          >
            <div className="pointer-events-none absolute inset-0 grain opacity-[0.07]" />
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              aria-label="Spare-parts BOM file"
              className="hidden"
              onChange={(e) => {
                onFiles(e.target.files);
                // Allow re-selecting the same file after a parse error.
                e.target.value = "";
              }}
            />
            <div className="flex flex-col items-start gap-4">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-navy text-paper">
                <Upload size={20} />
              </span>
              <div>
                <p className="text-lg font-medium">Drop a spare-parts BOM</p>
                <p className="mt-1 text-sm text-muted">CSV or Excel. Part Number is the only required column.</p>
              </div>
              <span className="inline-flex items-center gap-2 text-sm text-copper-2">
                Browse files <ArrowRight size={14} />
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-3xl bg-navy p-8 text-paper">
          <div>
            <Pill tone="copper">Demo plant data</Pill>
            <p className="serif mt-5 text-3xl leading-tight">New Line 3 weld cell. 4 robots. OEM wants a warehouse.</p>
            <p className="mt-3 text-sm leading-relaxed text-paper/65">
              Scrub 40 lines against 24 months of history from 18 sister robots. Then test a 30-day delay against a $50,000 budget.
            </p>
          </div>
          <button
            type="button"
            onClick={onDemo}
            className="mt-8 inline-flex items-center justify-center gap-2 rounded-full bg-copper px-5 py-3 text-sm font-medium text-white hover:bg-copper-2"
          >
            Run the Line 3 scrub <Sparkles size={16} />
          </button>
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-rose">{error}</p>}

      <div className="mt-10 flex flex-wrap items-center gap-6 text-[13px] text-muted">
        <button type="button" onClick={onTemplate} className="inline-flex items-center gap-2 hover:text-ink">
          <FileSpreadsheet size={15} /> Download a template (prefilled demo BOM)
        </button>
        <span>Matches {PLANT_NAME} · nothing leaves this machine unless you add an API key</span>
      </div>
    </main>
  );
}

function Analyzer({ step }: { step: number }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-6 py-20">
      <p className="text-[12px] tracking-[0.18em] text-copper uppercase">Working</p>
      <h2 className="serif mt-3 text-4xl">Reading the BOM like a planner would.</h2>
      <ol className="mt-10 space-y-3">
        {ANALYZE_STEPS.map((label, i) => {
          const done = i < step;
          const active = i === step;
          return (
            <li
              key={label}
              className={`flex items-center gap-3 rounded-2xl px-4 py-3 text-sm transition ${
                active ? "bg-white shadow-sm" : ""
              } ${done ? "text-ink" : active ? "text-ink" : "text-muted/60"}`}
            >
              <span
                className={`grid h-6 w-6 place-items-center rounded-full text-[11px] ${
                  done ? "bg-sage text-white" : active ? "bg-copper text-white" : "bg-paper-2 text-muted"
                }`}
              >
                {done ? <Check size={12} /> : i + 1}
              </span>
              {label}
            </li>
          );
        })}
      </ol>
    </main>
  );
}

function BriefingView({
  summary,
  briefing,
  onReview,
  onTable,
  onJump,
  onAcceptAll,
}: {
  summary: ScrubSummary;
  briefing: Briefing;
  onReview: () => void;
  onTable: () => void;
  onJump: (pn: string) => void;
  onAcceptAll?: () => void;
}) {
  const oemShare = briefing.oemSpend > 0 ? Math.min(100, (briefing.recommendedSpend / briefing.oemSpend) * 100) : 0;
  const stats = [
    { label: "Buy without a meeting", value: briefing.autoStock, hint: "clear history, obvious call" },
    { label: "Leave on the shelf", value: briefing.autoSkip, hint: `${briefing.alreadyCovered} already covered` },
    { label: "Needs a human", value: briefing.needsReview, hint: "the actual agenda" },
  ];
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-12">
      <p className="text-[12px] tracking-[0.18em] text-copper uppercase">
        {summary.equipmentName} · {partsPhrase(summary.parts.length, "line")}
      </p>
      <h2 className="serif mt-3 max-w-3xl text-4xl leading-tight sm:text-5xl">{briefing.headline}</h2>
      <p className="mt-6 max-w-3xl text-[17px] leading-relaxed text-muted">{briefing.narrative}</p>

      <div className="mt-10 grid gap-3 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-3xl bg-white/70 p-6">
            <p className="text-[12px] tracking-wide text-muted uppercase">{s.label}</p>
            <p className="serif mt-2 text-5xl">{s.value}</p>
            <p className="mt-2 text-sm text-muted">{s.hint}</p>
          </div>
        ))}
      </div>

      <div className="mt-3 rounded-3xl border border-line/80 p-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[12px] text-muted uppercase tracking-wide">OEM ask vs recommended buy</p>
            <p className="serif mt-2 text-3xl">
              {money(briefing.recommendedSpend)}
              <span className="ml-2 text-xl text-muted">/ {money(briefing.oemSpend)}</span>
            </p>
          </div>
          <p className="text-sm text-sage">{money(Math.max(0, briefing.savings))} not on a shelf</p>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-paper-2">
          <div className="h-full rounded-full bg-sage" style={{ width: `${Math.max(oemShare, 4)}%` }} />
        </div>
      </div>

      <LeadTimeScenario
        summary={summary}
        onExport={(csv) => downloadText(exportName(summary).replace(/\.csv$/, "-scenario.csv"), csv)}
      />

      {briefing.agenda.length > 0 && (
        <div className="mt-8">
          <p className="text-[12px] tracking-wide text-muted uppercase">Meeting agenda</p>
          <ul className="mt-3 divide-y divide-line/70 overflow-hidden rounded-3xl border border-line bg-white/70">
            {briefing.agenda.map((item, i) => (
              <li key={`${item.partNumber}-${i}`}>
                <button
                  type="button"
                  onClick={() => onJump(item.partNumber)}
                  className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left hover:bg-paper/80"
                >
                  <span>
                    <span className="font-mono text-[13px]">{item.partNumber}</span>
                    <span className="ml-2 text-sm text-muted">{item.description}</span>
                  </span>
                  <span className="shrink-0 text-sm text-muted">
                    OEM {item.oemSuggested} → buy {item.buy}
                    <span className="ml-2 hidden sm:inline">{money(item.unitCost)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-10 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onReview}
          className="inline-flex items-center gap-2 rounded-full bg-copper px-6 py-3 text-sm font-medium text-white hover:bg-copper-2"
        >
          {briefing.needsReview ? `Review ${partsPhrase(briefing.needsReview)}` : "See the result"} <ArrowRight size={16} />
        </button>
        <button
          type="button"
          onClick={onTable}
          className="rounded-full border border-line bg-white/60 px-6 py-3 text-sm hover:bg-white"
        >
          Browse every part
        </button>
        {onAcceptAll && (
          <button type="button" onClick={onAcceptAll} className="rounded-full px-6 py-3 text-sm text-muted hover:text-ink">
            Accept remaining as modeled
          </button>
        )}
      </div>
      <p className="mt-6 text-sm text-muted">
        {briefing.coveragePct}% of parts matched plant history · ~{briefing.meetingMinutesSaved} minutes of meeting avoided
      </p>
    </main>
  );
}

function ReviewView({
  current,
  index,
  total,
  pendingCount,
  askOpen,
  askInput,
  askThread,
  askBusy,
  setAskOpen,
  setAskInput,
  onAsk,
  onQty,
  onNote,
  onAccept,
  onSkip,
  onPrev,
  onNext,
}: {
  summary: ScrubSummary;
  current: ScrubResult;
  index: number;
  total: number;
  pendingCount: number;
  askOpen: boolean;
  askInput: string;
  askThread: { q: string; a: string; source: "local" | "openai" }[];
  askBusy: boolean;
  setAskOpen: (v: boolean) => void;
  setAskInput: (v: string) => void;
  onAsk: (q?: string) => void;
  onQty: (qty: number) => void;
  onNote: (note: string) => void;
  onAccept: () => void;
  onSkip: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const usage = current.match.plantPart?.usage24mo ?? [];
  const progress = total ? ((index + (current.action === "pending" ? 0 : 1)) / total) * 100 : 0;
  const prompts = ["Why this qty?", "What does history say?", "Why not the OEM qty?"];
  return (
    <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[1.15fr_0.85fr]">
      <section className="rounded-3xl bg-white/75 p-8 shadow-sm">
        <div className="h-1 overflow-hidden rounded-full bg-paper-2">
          <div className="h-full bg-copper transition-all" style={{ width: `${Math.max(progress, 8)}%` }} />
        </div>
        <div className="mt-4 flex items-center justify-between gap-4">
          <p className="text-[12px] tracking-[0.16em] text-muted uppercase">
            {index + 1} of {total} · {partsPhrase(pendingCount)} still open
          </p>
          <div className="flex items-center gap-1">
            <button type="button" className="rounded-full p-2 hover:bg-paper-2" onClick={onPrev} aria-label="Previous">
              <ChevronLeft size={18} />
            </button>
            <button type="button" className="rounded-full p-2 hover:bg-paper-2" onClick={onNext} aria-label="Next">
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Pill tone={current.action === "pending" ? "rose" : "sage"}>
            {current.action === "pending" ? "Needs a human" : decisionLabel(current.action)}
          </Pill>
          <Pill tone={current.criticality === "high" ? "rose" : current.criticality === "medium" ? "gold" : "default"}>
            {current.criticality} criticality
          </Pill>
          <Pill>{current.match.quality === "none" ? "No plant history" : `${current.match.quality} match`}</Pill>
          <Pill tone="navy">{Math.round(current.confidence)}% confidence</Pill>
        </div>
        <h2 className="mt-6 font-mono text-2xl tracking-tight sm:text-3xl">{current.line.partNumber}</h2>
        <p className="mt-2 text-lg text-muted">
          {current.line.description}
          <span className="text-ink/40"> · {current.line.manufacturer}</span>
        </p>
        <p className="mt-1 text-sm text-muted">{current.line.machineSystem}</p>

        <p className="mt-8 text-[17px] leading-relaxed">{current.rationale}</p>
        <ul className="mt-5 space-y-2 text-sm text-muted">
          {current.reviewReasons.map((r) => (
            <li key={r} className="flex gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-copper" />
              {r}
            </li>
          ))}
        </ul>
        <ul className="mt-4 space-y-1.5 text-sm text-muted">
          {current.bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>

        {usage.length > 0 && (
          <div className="mt-8 rounded-2xl bg-paper px-4 py-3">
            <div className="flex items-center justify-between text-[11px] tracking-wide text-muted uppercase">
              <span>24-month issues</span>
              <span>trend {current.trend}</span>
            </div>
            <Spark values={usage} className="mt-2 h-9 w-full text-copper" />
          </div>
        )}
      </section>

      <aside className="flex flex-col gap-4">
        <div className="rounded-3xl bg-navy p-7 text-paper">
          <p className="text-[12px] tracking-wide text-paper/55 uppercase">Buy for this cell</p>
          <div className="mt-5 grid grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] text-paper/50 uppercase">OEM asked</p>
              <p className="serif text-4xl">{current.line.oemSuggested}</p>
              <p className="mt-1 text-xs text-paper/45">{money(current.oemCost)}</p>
            </div>
            <div>
              <p className="text-[11px] text-copper uppercase">Model says</p>
              <p className="serif text-4xl">{current.incrementalStock}</p>
              <p className="mt-1 text-xs text-paper/45">{money(current.incrementalStock * current.line.unitCost)}</p>
            </div>
          </div>
          <div className="mt-6 flex items-center justify-between rounded-2xl bg-white/8 px-3 py-3">
            <button
              type="button"
              aria-label="Decrease agreed quantity"
              className="grid h-10 w-10 place-items-center rounded-full bg-white/10"
              onClick={() => onQty(Math.max(0, current.decidedQty - 1))}
            >
              <Minus size={16} />
            </button>
            <div className="text-center">
              <p className="text-[11px] text-paper/50 uppercase">Agreed qty</p>
              <p className="serif text-3xl">{current.decidedQty}</p>
            </div>
            <button
              type="button"
              aria-label="Increase agreed quantity"
              className="grid h-10 w-10 place-items-center rounded-full bg-white/10"
              onClick={() => onQty(current.decidedQty + 1)}
            >
              <Plus size={16} />
            </button>
          </div>
          <p className="mt-3 text-xs text-paper/45">
            On hand {current.onHand} · min {current.minStock} / max {current.maxStock} · {current.line.leadTimeDays} day lead
          </p>
          <textarea
            value={current.note}
            onChange={(e) => onNote(e.target.value)}
            placeholder="Note for stores / trades / purchasing…"
            className="mt-5 w-full resize-none rounded-2xl bg-white/8 px-3 py-2 text-sm text-paper placeholder:text-paper/35 outline-none focus-visible:ring-2 focus-visible:ring-paper/40"
            rows={2}
          />
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={onAccept}
              className="flex-1 rounded-full bg-copper py-3 text-sm font-medium hover:bg-copper-2"
            >
              Accept {current.decidedQty}
            </button>
            <button type="button" onClick={onSkip} className="rounded-full bg-white/10 px-4 py-3 text-sm">
              Stock none
            </button>
          </div>
          <p className="mt-4 flex items-center gap-1.5 text-[11px] text-paper/40">
            <Keyboard size={12} /> Y accept · N none · ← → move
          </p>
        </div>

        <div className="rounded-3xl border border-line bg-white/60 p-5">
          <button
            type="button"
            className="flex w-full items-center justify-between text-sm font-medium"
            aria-expanded={askOpen}
            onClick={() => setAskOpen(!askOpen)}
          >
            <span className="inline-flex items-center gap-2">
              <MessageCircle size={16} /> Ask why
            </span>
            {askOpen ? <X size={16} /> : <Sparkles size={16} className="text-copper" />}
          </button>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {prompts.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setAskOpen(true);
                  onAsk(p);
                }}
                className="rounded-full bg-paper px-2.5 py-1 text-[11px] text-muted hover:text-ink"
              >
                {p}
              </button>
            ))}
          </div>
          {askOpen && (
            <div className="mt-4">
              <div className="max-h-48 space-y-3 overflow-auto text-sm" aria-live="polite">
                {askThread.length === 0 && (
                  <p className="text-muted">Ask anything about this part. Answers locally without an API key, or via OpenAI when configured.</p>
                )}
                {askThread.map((t, i) => (
                  <div key={`${t.q}-${i}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium">{t.q}</p>
                      <span className="shrink-0 text-[10px] tracking-wide text-muted uppercase">
                        {t.source === "openai" ? "OpenAI" : "Local planner"}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-muted">{t.a}</p>
                  </div>
                ))}
                {askBusy && <p className="text-muted">Thinking…</p>}
              </div>
              <form
                className="mt-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  onAsk();
                }}
              >
                <input
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  className="flex-1 rounded-full border border-line bg-paper px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-copper/50"
                  placeholder="Ask about this part"
                />
                <button type="submit" aria-label="Send question" className="rounded-full bg-navy px-3 py-2 text-paper">
                  <ArrowRight size={16} />
                </button>
              </form>
            </div>
          )}
        </div>
      </aside>
    </main>
  );
}

function TableView({
  briefing,
  filter,
  setFilter,
  query,
  setQuery,
  filtered,
  expanded,
  setExpanded,
  onQty,
  onReviewPart,
}: {
  summary: ScrubSummary;
  briefing: Briefing;
  filter: "all" | "review" | "stock" | "skip";
  setFilter: (f: "all" | "review" | "stock" | "skip") => void;
  query: string;
  setQuery: (q: string) => void;
  filtered: ScrubResult[];
  expanded: ScrubResult | null;
  setExpanded: (part: ScrubResult | null) => void;
  onQty: (part: ScrubResult, qty: number) => void;
  onReviewPart: (part: ScrubResult) => void;
}) {
  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="serif text-3xl">Every part</h2>
          <p className="mt-1 text-sm text-muted">
            {money(briefing.recommendedSpend)} recommended vs {money(briefing.oemSpend)} OEM · {partsPhrase(filtered.length)} shown
          </p>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search part, description…"
          aria-label="Search parts"
          className="w-full max-w-xs rounded-full border border-line bg-white/70 px-4 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-copper/50"
        />
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {(
          [
            ["all", "All"],
            ["review", "Review"],
            ["stock", "Buy"],
            ["skip", "On shelf"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`rounded-full px-3 py-1.5 text-sm ${filter === id ? "bg-navy text-paper" : "bg-white/70 text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-6 overflow-auto rounded-3xl border border-line bg-white/70">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="sticky top-0 bg-paper-2/95 text-[11px] tracking-wide text-muted uppercase">
            <tr>
              <th className="px-4 py-3 font-medium">Part</th>
              <th className="px-4 py-3 font-medium">OEM</th>
              <th className="px-4 py-3 font-medium">Buy</th>
              <th className="px-4 py-3 font-medium">On hand</th>
              <th className="px-4 py-3 font-medium">Call</th>
              <th className="px-4 py-3 font-medium">Cost</th>
              <th className="px-4 py-3 font-medium">Vs OEM</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p, i) => (
              <Fragment key={`${p.line.partNumber}-${i}`}>
                <tr
                  className="cursor-pointer border-t border-line/70 hover:bg-paper/50"
                  onClick={() => setExpanded(expanded === p ? null : p)}
                >
                  <td className="px-4 py-3">
                    <p className="font-mono text-[13px]">{p.line.partNumber}</p>
                    <p className="text-muted">{p.line.description}</p>
                  </td>
                  <td className="px-4 py-3">{p.line.oemSuggested}</td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="number"
                      min={0}
                      value={p.decidedQty}
                      onChange={(e) =>
                        onQty(p, Math.max(0, Math.min(MAX_DECIDED_QTY, Number(e.target.value) || 0)))
                      }
                      className="w-16 rounded-md border border-line bg-paper px-2 py-1"
                    />
                  </td>
                  <td className="px-4 py-3">{p.onHand}</td>
                  <td className="px-4 py-3">
                    <Pill
                      tone={
                        p.decision === "needs_review" ? "rose" : p.decision === "auto_stock" ? "sage" : "default"
                      }
                    >
                      {decisionLabel(p.action === "pending" ? p.decision : p.action)}
                    </Pill>
                  </td>
                  <td className="px-4 py-3">{money(p.decidedQty * p.line.unitCost)}</td>
                  <td className={`px-4 py-3 ${p.savingsVsOem > 0 ? "text-sage" : p.savingsVsOem < 0 ? "text-rose" : "text-muted"}`}>
                    {money(p.savingsVsOem)}
                  </td>
                </tr>
                {expanded === p && (
                  <tr className="border-t border-line/40 bg-paper/40">
                    <td colSpan={7} className="px-4 py-3 text-sm text-muted">
                      <p className="text-ink">{p.rationale}</p>
                      {p.decision === "needs_review" && (
                        <button
                          type="button"
                          className="mt-2 text-copper-2 hover:underline"
                          onClick={() => onReviewPart(p)}
                        >
                          Open in review
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

function DoneView({
  summary,
  briefing,
  onExport,
  onReset,
  onReview,
  pendingCount,
}: {
  summary: ScrubSummary;
  briefing: Briefing;
  onExport: () => void;
  onReset: () => void;
  onReview: () => void;
  pendingCount: number;
}) {
  const buys = summary.parts.filter((p) => p.decidedQty > 0);
  const agreedCost = summary.parts.reduce((a, p) => a + p.decidedQty * p.line.unitCost, 0);
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-16">
      <p className="text-[12px] tracking-[0.18em] text-copper uppercase">Scrub closed</p>
      <h2 className="serif mt-3 text-5xl leading-tight">The room can go back to work.</h2>
      <p className="mt-5 text-lg text-muted">
        {partsPhrase(buys.length)} to buy for {summary.equipmentName}. {money(agreedCost)} against an OEM ask of{" "}
        {money(briefing.oemSpend)}.
      </p>
      {pendingCount > 0 && (
        <button type="button" onClick={onReview} className="mt-4 text-left text-sm text-rose hover:underline">
          {partsPhrase(pendingCount)} still open — back to review
        </button>
      )}
      {buys.length > 0 && (
        <ul className="mt-8 divide-y divide-line/70 overflow-hidden rounded-3xl border border-line bg-white/70">
          {buys.map((p, i) => (
            <li key={`${p.line.partNumber}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span>
                <span className="font-mono text-[13px]">{p.line.partNumber}</span>
                <span className="ml-2 text-muted">{p.line.description}</span>
              </span>
              <span className="shrink-0">
                {p.decidedQty} · {money(p.decidedQty * p.line.unitCost)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-10 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onExport}
          className="inline-flex items-center gap-2 rounded-full bg-navy px-6 py-3 text-sm text-paper"
        >
          <Download size={16} /> Export the decision
        </button>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-2 rounded-full border border-line px-6 py-3 text-sm"
        >
          <RotateCcw size={16} /> New BOM
        </button>
      </div>
    </main>
  );
}
