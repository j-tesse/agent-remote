import { describe, it, expect } from "vitest";
import { MEDIA_FRAMING, sessionFraming } from "./framing.js";

describe("sessionFraming", () => {
  it("teaches every framing-capable chat session to show media", () => {
    expect(sessionFraming({ chat: true, appends: true })).toBe(MEDIA_FRAMING);
    expect(MEDIA_FRAMING).toContain("![");
    expect(MEDIA_FRAMING).toMatch(/workspace/);
  });

  it("is nothing for terminals and harnesses without a hook", () => {
    expect(sessionFraming({ chat: false, appends: true })).toBeUndefined();
    expect(sessionFraming({ chat: true, appends: false })).toBeUndefined();
    // A caller's framing on a hook-less harness was never honoured either.
    expect(sessionFraming({ chat: true, appends: false, caller: "x" })).toBeUndefined();
  });

  it("keeps the base line first, then the caller's, then content", () => {
    const s = sessionFraming({ chat: true, appends: true, caller: "PR", content: "DOC" })!;
    expect(s.indexOf(MEDIA_FRAMING)).toBe(0);
    expect(s.indexOf("PR")).toBeGreaterThan(0);
    expect(s.indexOf("DOC")).toBeGreaterThan(s.indexOf("PR"));
    expect(s).toBe(`${MEDIA_FRAMING}\n\nPR\n\nDOC`);
  });
});
