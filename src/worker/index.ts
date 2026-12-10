// Worker scaffold. pg-boss queues and the Telegram bot arrive in Phase 4.
import pino from "pino";
import { env } from "../env";

const log = pino({ name: "worker" });
log.info({ nodeEnv: env.NODE_ENV }, "worker started; no jobs registered yet");

const keepAlive = setInterval(() => {}, 1 << 30);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    clearInterval(keepAlive);
    log.info({ signal }, "worker stopping");
    process.exit(0);
  });
}
