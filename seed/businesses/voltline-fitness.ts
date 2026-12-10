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
  } satisfies BusinessSettings,
};
