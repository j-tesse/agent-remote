// Co-create Create flow per media type: the content file, plus whatever a type
// ships beside it (learn → a copy of learnkit, so the page stays standalone;
// dataviz → a starter page + data script in the dashboard folder).

import { readFileSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  CONTENT_TYPES,
  learnKitDir,
  VIZ_PAGE,
  VIZ_SCRIPT,
  type ContentPointer,
} from "../shared/content.js";
import { ensureTextFile, resolveWithin } from "./files.js";

const KIT_SRC = fileURLToPath(new URL("../shared/learnkit/", import.meta.url));
const KIT_FILES = ["kit.css", "kit.js", "README.md"];

const VIZ_SRC = fileURLToPath(new URL("../shared/dataviz/", import.meta.url));

const kitFile = (name: string) => readFileSync(KIT_SRC + name, "utf8");

/** Create the pointer's file (and companions) if missing; never overwrites —
 * an existing page, or an older kit copy it was written against, is kept. */
export async function scaffoldContent(root: string, pointer: ContentPointer): Promise<void> {
  if (pointer.mediaType === "dataviz") {
    const dir = pointer.path;
    await ensureTextFile(root, `${dir}/${VIZ_PAGE}`, readFileSync(VIZ_SRC + "template.html", "utf8"));
    // Only a script we just created gets +x — never touch the user's own file's mode.
    if (await ensureTextFile(root, `${dir}/${VIZ_SCRIPT}`, readFileSync(VIZ_SRC + "read.sh", "utf8")))
      await chmod(resolveWithin(root, `${dir}/${VIZ_SCRIPT}`), 0o755);
    return;
  }
  if (CONTENT_TYPES[pointer.mediaType].pointer !== "file") return;
  if (pointer.mediaType !== "learn") {
    await ensureTextFile(root, pointer.path);
    return;
  }
  await ensureTextFile(root, pointer.path, kitFile("template.html"));
  const dir = learnKitDir(pointer.path);
  for (const name of KIT_FILES) await ensureTextFile(root, `${dir}/${name}`, kitFile(name));
}
