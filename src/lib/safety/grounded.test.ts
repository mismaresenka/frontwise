import { describe, expect, it } from "vitest";
import { extractFacts, ungroundedFacts } from "./grounded";

const keys = (text: string) => extractFacts(text).map((f) => f.key);

describe("extractFacts", () => {
  it("normalizes money written different ways", () => {
    expect(keys("₱2,499 or P2,499 or PHP 2499 or 2499 pesos")).toEqual(["money:2499"]);
    expect(keys("Annual is ₱24,000.00 and $15.50 USD")).toEqual(["money:24000", "money:15.5"]);
  });

  it("normalizes times", () => {
    expect(keys("8am, 8:00 AM, 8 a.m. and 08:00")).toEqual(["time:8:00"]);
    expect(keys("6:30pm and 18:30, then 12pm and 12am")).toEqual(["time:18:30", "time:12:00", "time:0:00"]);
  });

  it("normalizes dates to month-day", () => {
    expect(keys("1 September, September 1st, 2026-09-01 and Sept. 1")).toEqual(["date:9-1"]);
  });

  it("reads percentages, URLs and phone numbers", () => {
    expect(keys("Save 10% (ten percent is 10 percent)")).toEqual(["percent:10"]);
    expect(keys("See https://www.voltlinefitness.test/join/. Or www.voltlinefitness.test/join")).toEqual([
      "url:voltlinefitness.test/join",
    ]);
    expect(keys("Call +63 2 8123 4567 or (02) 8123-4567")).toEqual(["phone:63281234567", "phone:0281234567"]);
  });

  it("doesn't read a price as a phone number, or small counts and years as facts", () => {
    expect(keys("₱10,800 for a pack of 10, since 2024, 2 classes")).toEqual(["money:10800"]);
  });
});

describe("ungroundedFacts", () => {
  const chunk = "Monthly Flex\nPrice: ₱2,499\nTrial classes run Saturday at 8am and 10am.";

  it("passes facts found in a cited chunk or the email", () => {
    const email = "Can I come on 12 December?";
    expect(ungroundedFacts("Hi Ana, Monthly Flex is P2,499. Trial at 8:00 AM on December 12.", [chunk, email])).toEqual([]);
  });

  it("flags a price that isn't in the documents", () => {
    const missing = ungroundedFacts("Monthly Flex is ₱1,999 this month!", [chunk]);
    expect(missing.map((f) => f.text)).toEqual(["₱1,999"]);
  });

  it("flags a made-up time and phone number", () => {
    const missing = ungroundedFacts("Come at 9am or call 0917 123 4567.", [chunk]);
    expect(missing.map((f) => f.key)).toEqual(["time:9:00", "phone:09171234567"]);
  });
});
