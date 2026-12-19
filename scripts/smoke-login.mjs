// Smoke test against a running app: signed-out redirect, sign-in (wrong + right password), all pages, sign-out.
// Usage: pnpm smoke   (needs the app on localhost:3000 and a seeded owner)
const base = "http://localhost:3000";
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) process.exitCode = 1; };
const jar = new Map();
const store = (res) => {
  for (const c of res.headers.getSetCookie()) {
    const [pair, ...attrs] = c.split(";");
    const i = pair.indexOf("=");
    const name = pair.slice(0, i), value = pair.slice(i + 1);
    const expired = attrs.some((a) => /max-age=0/i.test(a)) || value === "";
    if (expired) jar.delete(name);
    else jar.set(name, value);
  }
};
const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
const get = async (path) => { const r = await fetch(base + path, { redirect: "manual", headers: { cookie: cookie() } }); store(r); return r; };

let r = await get("/inbox");
ok(r.status === 307 && r.headers.get("location")?.endsWith("/login"), `signed-out /inbox redirects to /login (${r.status})`);

r = await get("/b/voltline-fitness/chat");
const chatHtml = await r.text();
ok(r.status === 200 && chatHtml.includes("voltline-wordmark.svg"), `public chat page renders signed out (${r.status})`);
// notFound() inside a streamed Suspense boundary can't change the 200 already sent; the page shows the 404 instead.
r = await get("/b/no-such-business/chat");
ok((await r.text()).includes("could not be found"), "unknown business chat shows the not-found page");

r = await get("/login");
const html = await r.text();
ok(r.status === 200 && html.includes("Sign in"), "login page renders");

// Collect the hidden inputs React renders for a no-JS server-action form post.
const form = new FormData();
for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
  const name = m[0].match(/name="([^"]*)"/)?.[1];
  const value = m[0].match(/value="([^"]*)"/)?.[1] ?? "";
  if (name) form.append(name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
}
ok([...form.keys()].some((k) => k.startsWith("$ACTION")), "found server action fields");

const bad = new FormData();
for (const [k, v] of form) bad.append(k, v);
bad.append("email", process.env.OWNER_EMAIL); bad.append("password", "wrong-password-123");
r = await fetch(base + "/login", { method: "POST", body: bad, redirect: "manual", headers: { cookie: cookie() } });
const badHtml = await r.text();
ok(r.status === 200 && badHtml.includes("don&#x27;t match"), `wrong password shows an error (${r.status})`);
ok(badHtml.includes(`value="${process.env.OWNER_EMAIL}"`), "email is kept after a failed sign-in");

form.append("email", process.env.OWNER_EMAIL); form.append("password", process.env.OWNER_PASSWORD);
r = await fetch(base + "/login", { method: "POST", body: form, redirect: "manual", headers: { cookie: cookie() } });
store(r);
ok([303, 307].includes(r.status) && r.headers.get("location")?.endsWith("/"), `correct password redirects to / (${r.status})`);
ok([...jar.keys()].some((k) => k.includes("auth-token")), "session cookie set");

r = await get("/");
const dash = await r.text();
ok(r.status === 200 && dash.includes("Overview"), `dashboard renders when signed in (${r.status})`);
ok(dash.includes(process.env.OWNER_EMAIL), "sidebar shows the owner email");
for (const p of ["/inbox", "/approvals", "/tasks", "/conversations", "/unanswered", "/knowledge", "/runs", "/evals", "/settings"]) {
  r = await get(p); ok(r.status === 200, `${p} renders (${r.status})`);
}
r = await get("/login");
ok(r.status === 307 && r.headers.get("location")?.endsWith("/"), "signed-in /login redirects to /");

// Sign out via the sidebar form's action fields.
const outFields = new FormData();
const outForm = dash.match(/<form[^>]*>(?:(?!<\/form>).)*Sign out(?:(?!<\/form>).)*<\/form>/s)?.[0] ?? "";
for (const m of outForm.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
  const name = m[0].match(/name="([^"]*)"/)?.[1];
  const value = m[0].match(/value="([^"]*)"/)?.[1] ?? "";
  if (name) outFields.append(name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
}
r = await fetch(base + "/", { method: "POST", body: outFields, redirect: "manual", headers: { cookie: cookie() } });
store(r);
ok([303, 307].includes(r.status) && r.headers.get("location")?.endsWith("/login"), `sign out redirects to /login (${r.status})`);
r = await get("/");
ok(r.status === 307, `after sign-out / redirects again (${r.status})`);
