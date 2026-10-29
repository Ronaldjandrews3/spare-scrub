import { NextResponse } from "next/server";
import { localAnswer } from "@/lib/engine";
import type { ScrubResult, ScrubSummary } from "@/lib/types";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function isScrubResult(value: unknown): value is ScrubResult {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<ScrubResult>;
  return (
    typeof v.line === "object" &&
    v.line != null &&
    typeof v.line.partNumber === "string" &&
    Array.isArray(v.bullets)
  );
}

function isScrubSummary(value: unknown): value is ScrubSummary {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<ScrubSummary>;
  return Array.isArray(v.parts);
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Body must be valid JSON.");
  }

  const { question, part, summary } = (body ?? {}) as {
    question?: unknown;
    part?: unknown;
    summary?: unknown;
  };

  if (typeof question !== "string" || !question.trim()) {
    return badRequest("Missing question.");
  }
  if (question.length > 2000) {
    return badRequest("Question is too long (2000 character limit).");
  }
  if (!isScrubResult(part) || !isScrubSummary(summary)) {
    return badRequest("Malformed part data.");
  }

  const fallback = localAnswer(question, part, summary);
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    return NextResponse.json({ answer: fallback, source: "local" });
  }

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          {
            role: "system",
            content:
              "You are SpareScrub, a spare-parts planner for automotive manufacturing. Be concise, specific, and practical. Never invent usage numbers — only use the data provided. Speak like a sharp reliability engineer in a stores meeting.",
          },
          {
            role: "user",
            content: JSON.stringify({
              question,
              part: {
                pn: part.line.partNumber,
                description: part.line.description,
                oemSuggested: part.line.oemSuggested,
                unitCost: part.line.unitCost,
                leadTimeDays: part.line.leadTimeDays,
                onHand: part.onHand,
                recommendedBuy: part.incrementalStock,
                agreed: part.decidedQty,
                rationale: part.rationale,
                bullets: part.bullets,
                criticality: part.criticality,
                match: part.match.quality,
                usageAnnual: part.annualUsage,
                trend: part.trend,
              },
              bom: {
                equipment: summary.equipmentName,
                lines: summary.parts.length,
              },
            }),
          },
        ],
      }),
    });
    if (!res.ok) {
      return NextResponse.json({ answer: fallback, source: "local" });
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const answer = data.choices?.[0]?.message?.content?.trim() || fallback;
    return NextResponse.json({ answer, source: "openai" });
  } catch {
    return NextResponse.json({ answer: fallback, source: "local" });
  }
}
