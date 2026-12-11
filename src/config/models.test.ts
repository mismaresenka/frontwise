import { describe, expect, it } from "vitest";
import { computeCost } from "./models";

describe("computeCost", () => {
  it("prefers the cost OpenRouter reported", () => {
    expect(computeCost({ model: "x-ai/grok-4.3", tokensIn: 1000, tokensOut: 1000, reportedCostUsd: 0.5 })).toBe(0.5);
  });

  it("falls back to the price table", () => {
    // 1M in at $1.25 + 0.5M out at $2.50
    expect(computeCost({ model: "x-ai/grok-4.3", tokensIn: 1_000_000, tokensOut: 500_000 })).toBeCloseTo(2.5);
  });

  it("returns null for an unknown model or missing tokens", () => {
    expect(computeCost({ model: "acme/unknown", tokensIn: 10, tokensOut: 10 })).toBeNull();
    expect(computeCost({ model: "x-ai/grok-4.3", tokensIn: 10 })).toBeNull();
  });

  it("keeps a reported cost of 0", () => {
    expect(computeCost({ model: "x-ai/grok-4.3", tokensIn: 10, tokensOut: 10, reportedCostUsd: 0 })).toBe(0);
  });
});
