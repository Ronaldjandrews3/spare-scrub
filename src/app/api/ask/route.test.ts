import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";
import { DEMO_EQUIPMENT, demoBom } from "@/lib/demo-bom";
import { scrubBom } from "@/lib/engine";

function makeRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/ask", () => {
  const prevKey = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
  });

  it("returns 400 on invalid JSON", async () => {
    const res = await POST(makeRequest("{not-json"));
    expect(res.status).toBe(400);
  });

  it("returns 400 on missing, non-string, or oversized questions", async () => {
    const summary = scrubBom(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName);
    const part = summary.parts[0];

    expect((await POST(makeRequest({ question: 5, part, summary }))).status).toBe(400);
    expect((await POST(makeRequest({ question: "   ", part, summary }))).status).toBe(400);
    expect((await POST(makeRequest({ question: "x".repeat(2001), part, summary }))).status).toBe(400);
  });

  it("returns 400 on malformed part or summary payloads", async () => {
    const res = await POST(makeRequest({ question: "Why?", part: {}, summary: null }));
    expect(res.status).toBe(400);
  });

  it("serves deterministic local answers with ZERO OpenAI API key", async () => {
    const summary = scrubBom(demoBom, DEMO_EQUIPMENT.name, DEMO_EQUIPMENT.fileName);
    const part = summary.parts.find((p) => p.decision === "needs_review")!;

    const res = await POST(makeRequest({ question: "Why not the OEM qty?", part, summary }));
    expect(res.status).toBe(200);
    const payload = (await res.json()) as { answer: string; source: string };
    expect(payload.source).toBe("local");
    expect(payload.answer).toContain(`OEM asked for ${part.line.oemSuggested}`);
  });
});
