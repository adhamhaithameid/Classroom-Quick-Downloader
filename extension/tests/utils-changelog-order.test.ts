import { describe, expect, it, vi } from "vitest";
import { fetchChangelog } from "../entrypoints/utils/changelog";

describe("changelog order", () => {
  it("sorts by version, so a part with an older date stays above its release", async () => {
    vi.stubGlobal("chrome", { storage: { local: { set: vi.fn(async () => {}) } } });
    const versions = (await fetchChangelog())!.entries.map((entry) => entry.version);
    expect(versions.indexOf("1.8.9.1")).toBeLessThan(versions.indexOf("1.8.9"));
    expect(versions).toEqual([...versions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })));
    vi.unstubAllGlobals();
  });
});
