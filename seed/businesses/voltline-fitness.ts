import type { BusinessSettings } from "@/lib/db/schema";

// Fictional demo business (BUILD_PLAN §2.1). Always "Voltline Fitness", never "Volt".
// Domains use the reserved .test TLD so nothing points at a real site.
export const voltlineFitness = {
  name: "Voltline Fitness",
  slug: "voltline-fitness",
  industry: "gym",
  timezone: "Asia/Manila",
  emailSignature: "Cheers,\nThe Voltline Fitness team\nOpen late. Show up strong.\nvoltlinefitness.test",
  settings: {
    bannedPhrases: [
      "guarantee",
      "guaranteed",
      "refund approved",
      "medical advice",
      "legal advice",
      "lose weight fast",
      "cure",
    ],
    allowedLinkDomains: ["voltlinefitness.test"],
    followUpDays: 3,
    contactEmail: "hello@voltlinefitness.test",
    // Matches the class timetable: Saturday trial classes at 8am and 10am, 45 minutes (DECISIONS D34).
    trialSlots: [
      { weekday: 6, time: "08:00", durationMinutes: 45, capacity: 8 },
      { weekday: 6, time: "10:00", durationMinutes: 45, capacity: 8 },
    ],
  } satisfies BusinessSettings,
};
