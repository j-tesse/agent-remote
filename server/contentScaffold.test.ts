import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scaffoldContent } from "./contentScaffold.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("scaffoldContent", () => {
  it("creates an empty markdown file and nothing else", async () => {
    await scaffoldContent(root, { mediaType: "markdown", path: "notes.md" });
    expect(await readFile(join(root, "notes.md"), "utf8")).toBe("");
    expect(await readdir(root)).toEqual(["notes.md"]);
  });

  it("writes the learn template plus a kit copy beside it", async () => {
    await scaffoldContent(root, { mediaType: "learn", path: "lessons/a.html" });
    const page = await readFile(join(root, "lessons/a.html"), "utf8");
    expect(page).toContain('href="learnkit/kit.css"');
    expect(page).toContain('src="learnkit/kit.js"');
    expect((await readdir(join(root, "lessons/learnkit"))).sort()).toEqual([
      "README.md",
      "kit.css",
      "kit.js",
    ]);
    expect(await readFile(join(root, "lessons/learnkit/kit.js"), "utf8")).toMatch(/learnkit v1/);
  });

  it("never overwrites an existing page or kit", async () => {
    await mkdir(join(root, "learnkit"));
    await writeFile(join(root, "lesson.html"), "<p>mine</p>");
    await writeFile(join(root, "learnkit/kit.css"), "/* old */");
    await scaffoldContent(root, { mediaType: "learn", path: "lesson.html" });
    expect(await readFile(join(root, "lesson.html"), "utf8")).toBe("<p>mine</p>");
    expect(await readFile(join(root, "learnkit/kit.css"), "utf8")).toBe("/* old */");
    // Missing companions are still filled in.
    expect(await readFile(join(root, "learnkit/kit.js"), "utf8")).toMatch(/learnkit v1/);
  });

  it("creates a dashboard folder with a starter page and an executable read.sh", async () => {
    await scaffoldContent(root, { mediaType: "dataviz", path: "viz" });
    expect((await readdir(join(root, "viz"))).sort()).toEqual(["index.html", "read.sh"]);
    expect(await readFile(join(root, "viz/index.html"), "utf8")).toContain("viz.onData");
    expect((await stat(join(root, "viz/read.sh"))).mode & 0o111).toBeTruthy();
  });

  it("leaves an existing dashboard's files (and their modes) alone", async () => {
    await mkdir(join(root, "viz"));
    await writeFile(join(root, "viz/read.sh"), "echo mine", { mode: 0o644 });
    await scaffoldContent(root, { mediaType: "dataviz", path: "viz" });
    expect(await readFile(join(root, "viz/read.sh"), "utf8")).toBe("echo mine");
    expect((await stat(join(root, "viz/read.sh"))).mode & 0o111).toBe(0);
    expect(await readFile(join(root, "viz/index.html"), "utf8")).toContain("viz.onData");
  });

  it("refuses to escape the folder", async () => {
    await expect(
      scaffoldContent(root, { mediaType: "learn", path: "../x.html" }),
    ).rejects.toThrow();
  });
});
