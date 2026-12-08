import { describe, expect, it } from "vitest";

import { timeAgo } from "./relative";

const now = new Date("2026-12-08T12:00:00.000Z");
const before = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("timeAgo", () => {
  it("says just now inside a minute, and for an instant a little ahead", () => {
    expect(timeAgo(before(30_000), now)).toBe("just now");
    expect(timeAgo(before(-5_000), now)).toBe("just now");
  });

  it("counts minutes, hours and days, singular at one", () => {
    expect(timeAgo(before(60_000), now)).toBe("1 minute ago");
    expect(timeAgo(before(59 * 60_000), now)).toBe("59 minutes ago");
    expect(timeAgo(before(2 * 3_600_000), now)).toBe("2 hours ago");
    expect(timeAgo(before(24 * 3_600_000), now)).toBe("1 day ago");
    expect(timeAgo(before(3 * 24 * 3_600_000), now)).toBe("3 days ago");
  });
});
