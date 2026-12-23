import { and, count, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { businesses, calendarEvents, conversations, type TrialSlot } from "@/lib/db/schema";

// Trial bookings until Phase 7 moves them to GHL (DECISIONS D34). Phase 7 swaps freeSlots() and bookTrial()
// for GHL calls; the chat tools call only these two functions.

export const BOOKING_WEEKS = 4;
/** No booking a class that starts within the hour: the front desk needs notice. */
const MIN_NOTICE_MS = 60 * 60 * 1000;
const TRIAL_TITLE = "Trial class";

type Business = { id: string; timezone: string; settings: { trialSlots?: TrialSlot[] } };
export type Source = "web" | "eval";
export type Slot = { slotId: string; startsAt: Date; endsAt: Date; label: string; capacity: number };
export type FreeSlot = { slotId: string; label: string; placesLeft: number };

/** Minutes the zone is ahead of UTC at that instant (Manila: +480). */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** The instant a local wall-clock time happens in a zone. Correct except inside a DST gap (none in Manila). */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetMinutes(new Date(guess), timeZone) * 60_000;
  return new Date(guess - offsetMinutes(new Date(first), timeZone) * 60_000);
}

/** "Saturday 26 December, 8:00am" in the business's zone. */
export function slotLabel(at: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long" }).format(at);
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true })
    .format(at)
    .replace(/\s/g, "")
    .toLowerCase();
  return `${day.replace(",", "")}, ${time}`;
}

/** Every trial class in the next BOOKING_WEEKS weeks that starts at least an hour from now. */
export function upcomingSlots(business: Business, now = new Date()): Slot[] {
  const tz = business.timezone;
  const slots: Slot[] = [];
  for (let d = 0; d < BOOKING_WEEKS * 7; d++) {
    // The local calendar date d days after today's local date.
    const local = new Date(now.getTime() + offsetMinutes(now, tz) * 60_000);
    const date = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + d));
    for (const trial of business.settings.trialSlots ?? []) {
      if (date.getUTCDay() !== trial.weekday) continue;
      const [hour, minute] = trial.time.split(":").map(Number) as [number, number];
      const startsAt = zonedTime(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, minute, tz);
      if (startsAt.getTime() - now.getTime() < MIN_NOTICE_MS) continue;
      slots.push({
        slotId: startsAt.toISOString(),
        startsAt,
        endsAt: new Date(startsAt.getTime() + trial.durationMinutes * 60_000),
        label: slotLabel(startsAt, tz),
        capacity: trial.capacity,
      });
    }
  }
  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Bookings per slot start, counting only conversations of the same source: eval bookings never take real places. */
async function takenBySlot(tx: Pick<typeof db, "select">, businessId: string, source: Source, starts: Date[]) {
  if (starts.length === 0) return new Map<number, number>();
  const rows = await tx
    .select({ startsAt: calendarEvents.startsAt, taken: count() })
    .from(calendarEvents)
    .innerJoin(conversations, eq(conversations.id, calendarEvents.conversationId))
    .where(and(eq(calendarEvents.businessId, businessId), eq(conversations.source, source), inArray(calendarEvents.startsAt, starts)))
    .groupBy(calendarEvents.startsAt);
  return new Map(rows.map((r) => [r.startsAt.getTime(), r.taken]));
}

/** Open trial times with places left. Never says who booked them. */
export async function freeSlots(business: Business, source: Source, now = new Date()): Promise<FreeSlot[]> {
  const slots = upcomingSlots(business, now);
  const taken = await takenBySlot(db, business.id, source, slots.map((s) => s.startsAt));
  return slots
    .map((s) => ({ slotId: s.slotId, label: s.label, placesLeft: s.capacity - (taken.get(s.startsAt.getTime()) ?? 0) }))
    .filter((s) => s.placesLeft > 0);
}

export type BookingResult =
  | { status: "booked" | "already_booked"; slotId: string; label: string; eventId: string }
  | { status: "full" | "unknown_slot"; slotId: string; label?: string };

/**
 * Books a trial place for a conversation. The slot must be a real upcoming one; capacity is checked and the
 * place taken in one transaction that locks the business row, so two visitors can't both take the last place.
 * Booking the same slot again in the same conversation returns the existing booking.
 */
export async function bookTrial(input: {
  business: Business;
  conversationId: string;
  source: Source;
  slotId: string;
  name: string;
  email: string;
  now?: Date;
}): Promise<BookingResult> {
  const slot = upcomingSlots(input.business, input.now).find((s) => s.slotId === input.slotId);
  if (!slot) return { status: "unknown_slot", slotId: input.slotId };

  return db.transaction(async (tx) => {
    await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.id, input.business.id)).for("update");

    const [existing] = await tx
      .select({ id: calendarEvents.id })
      .from(calendarEvents)
      .where(and(eq(calendarEvents.conversationId, input.conversationId), eq(calendarEvents.startsAt, slot.startsAt)));
    if (existing) return { status: "already_booked", slotId: slot.slotId, label: slot.label, eventId: existing.id };

    const taken = (await takenBySlot(tx, input.business.id, input.source, [slot.startsAt])).get(slot.startsAt.getTime()) ?? 0;
    if (taken >= slot.capacity) return { status: "full", slotId: slot.slotId, label: slot.label };

    const [event] = await tx
      .insert(calendarEvents)
      .values({
        businessId: input.business.id,
        conversationId: input.conversationId,
        title: `${TRIAL_TITLE}: ${input.name}`,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        attendeeName: input.name,
        attendeeEmail: input.email,
      })
      .returning({ id: calendarEvents.id });
    return { status: "booked", slotId: slot.slotId, label: slot.label, eventId: event!.id };
  });
}
