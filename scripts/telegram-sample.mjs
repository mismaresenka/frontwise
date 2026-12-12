// Puts one sample draft in front of the owner on Telegram, imitating n8n W1 with no paid call: register and
// classify an email through the internal API, insert a draft as already checked, record a fake Gmail draft id and
// request approval. The worker then sends the approval message. Run with the app (`pnpm dev`) and the worker up:
// `pnpm telegram:sample`. Leaves a test email ("Sample: trial class …", source: test) in the database.
import postgres from "postgres";

const base = process.env.APP_BASE_URL ?? "http://localhost:3000";
const api = async (method, path, body) => {
  const res = await fetch(`${base}/api/internal${path}`, {
    method,
    headers: { "content-type": "application/json", "x-internal-secret": process.env.INTERNAL_API_SECRET },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
};

const sql = postgres(process.env.DATABASE_URL, { max: 1 });
try {
  const [business] = await sql`select email_signature from businesses where slug = 'voltline-fitness'`;
  if (!business) throw new Error("Voltline Fitness isn't seeded: run `pnpm db:seed`");
  const tag = new Date().toISOString().slice(11, 19);

  const { emailId } = await api("POST", "/emails", {
    businessSlug: "voltline-fitness",
    gmailMessageId: `sample-${Date.now()}`,
    gmailThreadId: `sample-thread-${Date.now()}`,
    fromEmail: "ana@example.com",
    fromName: "Ana",
    subject: `Sample: trial class ${tag}`,
    bodyText: "Hi! Can I try a class this Saturday morning?",
    receivedAt: new Date().toISOString(),
    source: "test",
  });
  await api("PATCH", `/emails/${emailId}`, {
    category: "booking",
    urgency: "normal",
    needsReply: true,
    summary: "Wants to try a class on Saturday morning.",
  });
  const body = `Hey Ana, trial classes run Saturdays at 8am and 10am. Want me to book you in?\n\n${business.email_signature}`;
  const [draft] = await sql`insert into drafts (email_id, version, body_text, citations, model, status, check_result)
    values (${emailId}, 1, ${body}, '[]', 'sample', 'awaiting_approval',
            ${sql.json({ verdict: "pass", checks: [], review: { verdict: "pass", issues: [] }, note: "telegram:sample" })})
    returning id`;
  await api("POST", "/drafts", { draftId: draft.id, gmailDraftId: `sample-${Date.now()}` });
  const { approvalId } = await api("POST", "/approvals", { draftId: draft.id });
  console.log(`Approval ${approvalId} queued: the worker sends it to Telegram within a few seconds.`);
} finally {
  await sql.end();
}
