import { eq } from "drizzle-orm";
import type { AlertsNotifyJob } from "@/lib/contracts/jobs";
import { db } from "@/lib/db/client";
import { alerts } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { alertMessage } from "../telegram/format";
import type { TelegramDeps } from "./telegram-send";

/** alerts.notify: sends a stored alert once; delivered_at marks it so a retry doesn't send it again. */
export async function handleAlertsNotify(job: AlertsNotifyJob, { api, ownerChatId }: TelegramDeps): Promise<void> {
  const [alert] = await db.select().from(alerts).where(eq(alerts.id, job.alertId));
  if (!alert) return logger.warn({ alertId: job.alertId }, "alert to deliver no longer exists");
  if (alert.deliveredAt) return;
  await api.sendMessage(ownerChatId, alertMessage(alert.level, alert.message));
  await db.update(alerts).set({ deliveredAt: new Date() }).where(eq(alerts.id, alert.id));
}
