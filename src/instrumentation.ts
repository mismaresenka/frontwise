// Runs once when the Next.js server starts: importing env makes a bad .env fail fast.
export async function register() {
  await import("./env");
}
