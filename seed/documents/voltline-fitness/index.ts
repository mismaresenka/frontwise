// Voltline Fitness knowledge base, deliberately a bit messy (BUILD_PLAN Phase 2): mixed formats,
// inconsistent prices ("P1,799" vs "₱"), a moved class, and an outdated cancellation policy that
// conflicts with the current one. Every address and contact detail is fictional.
export const voltlineDocuments = [
  { file: "pricing.csv", title: "Pricing", effectiveDate: "2026-09-01" },
  { file: "class-timetable.md", title: "Class timetable", effectiveDate: "2026-11-01" },
  { file: "membership-terms.pdf", title: "Membership terms", effectiveDate: "2026-09-01" },
  { file: "cancellation-policy-2026.md", title: "Cancellation policy", effectiveDate: "2026-09-01" },
  { file: "faq.md", title: "FAQ", effectiveDate: "2026-10-15" },
  { file: "cancellation-policy-2024.md", title: "Cancellation policy (2024)", effectiveDate: "2024-03-01", superseded: true },
] as const;
