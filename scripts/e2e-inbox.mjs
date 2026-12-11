// End-to-end check of the inbox flow against a running app (`pnpm build && pnpm start`), imitating n8n W1/W2
// over HTTP and clicking Approve without JavaScript. Run: `pnpm e2e:inbox`. Needs the seeded dev database,
// Ollama (knowledge search), and OWNER_EMAIL/OWNER_PASSWORD in .env. Costs nothing: the first draft fails a
// rule (so the paid review is skipped), and the passing v2 is inserted as already checked instead of calling
// the reviewer. Leaves a test email ("E2E trial class …", source: test) in the database.
import postgres from "postgres";
const base = "http://localhost:3000";
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"} ${m}`); if (!c) process.exitCode = 1; };
const jar = new Map();
const store = (res) => { for (const c of res.headers.getSetCookie()) { const [pair] = c.split(";"); const i = pair.indexOf("="); jar.set(pair.slice(0, i), pair.slice(i + 1)); } };
const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
const decode = (s) => s.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const formWith = (html, has) => [...html.matchAll(/<form[^>]*>(?:(?!<\/form>)[\s\S])*<\/form>/g)].map((m) => m[0]).find((x) => x.includes(has)) ?? "";
const fields = (f) => { const fd = new FormData(); for (const m of f.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) { const n = m[0].match(/name="([^"]*)"/)?.[1]; if (n) fd.append(n, decode(m[0].match(/value="([^"]*)"/)?.[1] ?? "")); } return fd; };
const get = async (p) => { const r = await fetch(base + p, { redirect: "manual", headers: { cookie: cookie() } }); store(r); return r; };
const post = async (p, fd) => { const r = await fetch(base + p, { method: "POST", body: fd, redirect: "manual", signal: AbortSignal.timeout(30000), headers: { cookie: cookie(), origin: base } }); store(r); return r; };
const api = async (method, path, body) => { const r = await fetch(`${base}/api/internal${path}`, { method, headers: { "content-type": "application/json", "x-internal-secret": process.env.INTERNAL_API_SECRET }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const sql = postgres(process.env.DATABASE_URL);
const sig = (await sql`select email_signature from businesses where slug='voltline-fitness'`)[0].email_signature;
const tag = Date.now();

const reg = await api("POST", "/emails", { businessSlug: "voltline-fitness", gmailMessageId: `e2e-${tag}`, gmailThreadId: `t-${tag}`, fromEmail: "ana@example.com", fromName: "Ana", subject: `E2E trial class ${tag}`, bodyText: "Can I try a class on Saturday?", receivedAt: new Date().toISOString(), source: "test" });
ok(reg.body.status === "new", `register (${reg.status})`);
const emailId = reg.body.emailId;
const cls = await api("PATCH", `/emails/${emailId}`, { category: "booking", urgency: "normal", needsReply: true, summary: "Wants a Saturday trial." });
ok(cls.body.status === "drafting", `classify → ${cls.body.status}`);
const ks = await api("POST", "/tools/knowledge-search", { businessSlug: "voltline-fitness", query: "trial class Saturday", limit: 3 });
const chunkId = ks.body.results?.[0]?.chunkId;
ok(Boolean(chunkId), `knowledge search found a chunk (${ks.status})`);
const held = await api("POST", "/tools/check-draft", { emailId, body: `Hey Ana, a trial class is ₱999 on Saturday.\n\n${sig}`, citations: [{ chunkId, quote: "trial" }], model: "x-ai/grok-4.3", to: ["ana@example.com"] });
ok(held.body.verdict === "fail" && held.body.review?.verdict === "skipped", `made-up price held, review skipped (${held.status} ${held.body.verdict})`);
ok((await api("POST", "/approvals", { draftId: held.body.draftId })).status === 409, "held draft can't be sent for approval");

// A passing v2 without paying for the review: mark it passed directly, then go through /drafts and /approvals.
const [v2] = await sql`insert into drafts (email_id, version, body_text, citations, model, status, check_result)
  values (${emailId}, 2, ${`Hey Ana, see you Saturday?\n\n${sig}`}, '[]', 'x-ai/grok-4.3', 'awaiting_approval', ${sql.json({ verdict: "pass", checks: [], review: { verdict: "pass", issues: [] } })}) returning id`;
await sql`update drafts set status='superseded' where email_id=${emailId} and version=1`;
ok((await api("POST", "/drafts", { draftId: v2.id, gmailDraftId: "r-e2e" })).status === 200, "record Gmail draft id");
const ap = await api("POST", "/approvals", { draftId: v2.id });
ok(ap.status === 201, `approval requested (${ap.status})`);
const pend = await api("GET", "/approvals/pending");
ok(pend.body.items.some((i) => i.draftId === v2.id), "pending approvals list it");

const login = fields(formWith(await (await get("/login")).text(), "Sign in")); login.append("email", process.env.OWNER_EMAIL); login.append("password", process.env.OWNER_PASSWORD);
await post("/login", login);
const inbox = await (await get(`/inbox?category=booking&status=awaiting_approval`)).text();
ok(inbox.includes(`E2E trial class ${tag}`), "inbox list shows it with filters");
const detail = await (await get(`/inbox/${emailId}`)).text();
ok(detail.includes("Version 2") && detail.includes("Version 1") && detail.includes("isn&#x27;t in the cited documents") || detail.includes("isn't in the cited documents"), "detail shows both versions and the failed rule reason");
const appr = await (await get("/approvals")).text();
const form = formWith(appr, v2.id);
ok(Boolean(form), "approvals page lists the draft");
const fd = fields(form); fd.append("decision", "approve");
try {
  const r = await post("/approvals", fd);
  const t = await r.text();
  ok(r.status === 200 && t.includes("mocked"), `no-JS Approve (${r.status})`);
} catch (e) { ok(false, `no-JS Approve: ${e.name}`); }
ok((await sql`select status from inbound_emails where id=${emailId}`)[0].status === "approved", "email is approved");
const sent = await api("POST", "/sent", { draftId: v2.id, gmailMessageId: `gm-${tag}` });
ok(sent.status === 200, "record sent");
const task = await api("POST", "/tasks", { businessSlug: "voltline-fitness", googleTaskId: `gt-${tag}`, title: `E2E follow up ${tag}`, sourceEmailId: emailId });
ok(task.status === 200, "mirror task");
ok((await (await get("/tasks")).text()).includes(`E2E follow up ${tag}`), "tasks page shows it");
await sql.end();
