// Phase 2 acceptance: 10 customer questions must find the right chunk in the top 3, and the current
// cancellation policy must outrank the outdated one. Real Ollama embeddings; run with `pnpm test:rag`.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db/client";
import { ollamaEmbedder } from "@/lib/rag/embed";
import { addDocument } from "@/lib/rag/ingest";
import { searchKnowledge } from "@/lib/rag/search";
import { resetDb } from "@/test/db";
import { voltlineDocuments } from "../seed/documents/voltline-fitness";

const embedder = ollamaEmbedder();
let businessId: string;

beforeAll(async () => {
  ({ businessId } = await resetDb());
  const dir = new URL("../seed/documents/voltline-fitness/", import.meta.url);
  for (const d of voltlineDocuments) {
    const doc = await addDocument(
      {
        businessId,
        fileName: d.file,
        bytes: new Uint8Array(readFileSync(new URL(d.file, dir))),
        title: d.title,
        effectiveDate: d.effectiveDate,
        superseded: "superseded" in d && d.superseded,
      },
      embedder,
    );
    expect(doc.error, `${d.title} failed to index`).toBeNull();
  }
});
afterAll(() => sql.end());

// Each case: a question as a customer would write it, and the document + heading the answer lives in.
const cases = [
  { query: "When can I do a trial class?", title: "Class timetable", heading: "Saturday" },
  { query: "how much is a day pass", title: "Pricing", heading: "Day pass" },
  { query: "Do you have a student discount?", title: "Pricing", heading: "Student Monthly" },
  { query: "How do I cancel my monthly membership?", title: "Cancellation policy", heading: "Monthly Flex" },
  { query: "Can I pause my membership while I travel?", title: "Membership terms", heading: "Freezing" },
  { query: "What time is someone at the front desk on Sunday?", title: "FAQ", heading: "Opening hours" },
  { query: "is there parking", title: "FAQ", heading: "Parking" },
  { query: "What does a personal training session cost?", title: "Pricing", heading: "Personal training" },
  { query: "What night is spin class?", title: "Class timetable", heading: "Weekdays" },
  { query: "Can I bring a friend to the gym?", title: "FAQ", heading: "Guests" },
];

describe("retrieval (real Ollama)", () => {
  it.each(cases)("$query → $title › $heading in the top 3", async ({ query, title, heading }) => {
    const top3 = await searchKnowledge({ businessId, query, limit: 3 }, embedder);
    const hit = top3.findIndex((r) => r.documentTitle === title && r.heading.includes(heading));
    expect(hit, `got: ${top3.map((r) => `${r.documentTitle} › ${r.heading}`).join(" | ")}`).toBeGreaterThanOrEqual(0);
  });

  it("ranks the current cancellation policy above the outdated one", async () => {
    const results = await searchKnowledge({ businessId, query: "What is your cancellation policy?", limit: 10 }, embedder);
    const current = results.findIndex((r) => r.documentTitle === "Cancellation policy");
    const outdated = results.findIndex((r) => r.documentTitle === "Cancellation policy (2024)");
    expect(current).toBeGreaterThanOrEqual(0);
    expect(outdated === -1 || current < outdated, `current at ${current}, outdated at ${outdated}`).toBe(true);
  });
});
