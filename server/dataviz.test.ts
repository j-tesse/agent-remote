import { describe, expect, it } from "vitest";
import { parseVizConfig, resolveWatch } from "./dataviz.js";

describe("parseVizConfig", () => {
  it("defaults to read.sh with no watch list when absent", () => {
    expect(parseVizConfig(null)).toEqual({ config: { script: "read.sh", watch: [] } });
  });

  it("reads script and watch", () => {
    const { config } = parseVizConfig('{"script":" gen.py ","watch":["../d.jsonl"," /x/y.json"]}');
    expect(config).toEqual({ script: "gen.py", watch: ["../d.jsonl", "/x/y.json"] });
  });

  it("accepts a single watch string and drops junk entries", () => {
    expect(parseVizConfig('{"watch":"a.json"}').config.watch).toEqual(["a.json"]);
    expect(parseVizConfig('{"watch":["a", 3, "", null]}').config.watch).toEqual(["a"]);
    expect(parseVizConfig('{"script": 5}').config.script).toBe("read.sh");
  });

  it("falls back to defaults with a warning on bad JSON or a non-object", () => {
    for (const text of ["{nope", "[1]", "null"]) {
      const r = parseVizConfig(text);
      expect(r.config).toEqual({ script: "read.sh", watch: [] });
      expect(r.warning).toMatch(/config\.json/);
    }
  });
});

describe("resolveWatch", () => {
  it("resolves relative to the dashboard dir, keeps absolute paths", () => {
    expect(resolveWatch("/r/viz", "../data/a.jsonl")).toBe("/r/data/a.jsonl");
    expect(resolveWatch("/r/viz", "/abs/b.json")).toBe("/abs/b.json");
    expect(resolveWatch("/r/viz", "~/c.json")).not.toContain("~");
  });
});
