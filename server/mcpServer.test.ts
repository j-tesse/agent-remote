import { describe, expect, it } from "vitest";
import { bearerOk } from "./mcpServer.js";

describe("bearerOk", () => {
  it("accepts only the exact bearer token", () => {
    expect(bearerOk("Bearer s3cret", "s3cret")).toBe(true);
    expect(bearerOk(undefined, "s3cret")).toBe(false);
    expect(bearerOk("s3cret", "s3cret")).toBe(false);
    expect(bearerOk("Bearer s3creT", "s3cret")).toBe(false);
    expect(bearerOk("Bearer s3cret-longer", "s3cret")).toBe(false);
  });
  it("never accepts with an empty configured token", () => {
    expect(bearerOk("Bearer ", "")).toBe(false);
  });
});
