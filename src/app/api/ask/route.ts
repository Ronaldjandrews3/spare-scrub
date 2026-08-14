import { NextResponse } from "next/server";
import { localAnswer } from "@/lib/engine";
import type { ScrubResult, ScrubSummary } from "@/lib/types";

export async function POST(req: Request) {
  const body = (await req.json()) as {
    question: string;
    part: ScrubResult;
    summary: ScrubSummary;
  };
  const { question, part, summary } = body;
  if (!question?.trim() || !part || !summary) {
    return NextResponse.json({ error: "Missing question" }, { status: 400 });
  }

  const fallback = localAnswer(question, part, summary);
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    return NextResponse.json({ answer: fallback, source: "local" });
  }

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.2,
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
              pack: {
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
