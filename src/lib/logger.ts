import pino from "pino";

export const logger = pino({ name: "app", level: process.env.NODE_ENV === "test" ? "silent" : "info" });
