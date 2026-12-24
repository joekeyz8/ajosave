import { formatLastUpdated } from "../LastUpdatedNotice";

describe("formatLastUpdated (issue #404)", () => {
  const now = 10 * 60 * 60_000;
  it("formats minutes and hours", () => {
    expect(formatLastUpdated(now, now)).toBe("Last updated just now");
    expect(formatLastUpdated(now - 60_000, now)).toBe("Last updated 1 minute ago");
    expect(formatLastUpdated(now - 5 * 60_000, now)).toBe("Last updated 5 minutes ago");
    expect(formatLastUpdated(now - 2 * 60 * 60_000, now)).toBe("Last updated 2 hours ago");
  });
});
