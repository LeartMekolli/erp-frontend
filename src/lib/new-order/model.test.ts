import { describe, expect, it } from "vitest";

import { fileSize } from "./model";

describe("fileSize", () => {
  it("says megabytes with one decimal", () => {
    expect(fileSize(Math.round(2.4 * 1024 * 1024))).toBe("2.4 MB");
  });

  it("says kilobytes as whole numbers", () => {
    expect(fileSize(820 * 1024)).toBe("820 KB");
  });

  it("says bytes below a kilobyte", () => {
    expect(fileSize(12)).toBe("12 bytes");
  });
});
