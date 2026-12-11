import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db/client";
import { addDocument } from "@/lib/rag/ingest";
import { internalRequest, noParams, resetDb } from "@/test/db";
import { fakeEmbedder } from "@/test/fake-embedder";
import { POST } from "./route";

// Fake Ollama: the route uses the real Ollama client, pointed at ollama.test by the Vitest env.
const fake = fakeEmbedder();
const server = setupServer(
  http.post("http://ollama.test:11434/api/embed", async ({ request }) => {
    const { input } = (await request.json()) as { input: string[] };
    return HttpResponse.json({ embeddings: await fake.embedDocuments(input) });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await sql.end();
});

beforeEach(async () => {
  const { businessId } = await resetDb();
  await addDocument(
    { businessId, fileName: "timetable.md", bytes: new TextEncoder().encode("## Saturday\n\nTrial classes at 8am and 10am."), effectiveDate: "2026-11-01" },
    fake,
  );
});

const search = (body: unknown, secret?: string | null) =>
  POST(internalRequest("/api/internal/tools/knowledge-search", { body, secret }), noParams);

describe("POST /api/internal/tools/knowledge-search", () => {
  it("returns ranked chunks with their document's date and status", async () => {
    const res = await search({ businessSlug: "voltline-fitness", query: "trial classes saturday" });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results[0]).toMatchObject({
      heading: "Saturday",
      documentTitle: "timetable",
      effectiveDate: "2026-11-01",
      superseded: false,
    });
    expect(results[0].content).toContain("8am and 10am");
  });

  it("requires the secret and a known business", async () => {
    expect((await search({ businessSlug: "voltline-fitness", query: "x" }, null)).status).toBe(401);
    expect((await search({ businessSlug: "nope", query: "x" })).status).toBe(404);
    expect((await search({ businessSlug: "voltline-fitness", query: "  " })).status).toBe(400);
  });

  it("answers 503 embeddings_unavailable when Ollama is down", async () => {
    server.use(http.post("http://ollama.test:11434/api/embed", () => HttpResponse.error()));
    const res = await search({ businessSlug: "voltline-fitness", query: "trial" });
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("embeddings_unavailable");
  });
});
