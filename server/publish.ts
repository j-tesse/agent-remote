// Public artifacts: a co-create page published as a standalone HTML snapshot,
// served without login at /p/<id>. Visitors only ever get that stored file —
// never the folder, the API or a dashboard's data script. DB-free (store injected).

import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, renameSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CONTENT_TYPES, type ContentPointer, type PublishedPage } from "../shared/content.js";

export interface PublishStore {
  list(): PublishedPage[];
  get(id: string): PublishedPage | undefined;
  upsert(page: PublishedPage): void;
  remove(id: string): void;
}

export const PUBLIC_PREFIX = "/p/";

/** The page is agent-written script on the app's own origin: `sandbox` without
 * allow-same-origin makes that origin opaque, and connect-src keeps it off /api + /ws. */
export const PUBLIC_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": [
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
    "default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'",
    "connect-src data: blob:",
    "object-src 'none'",
    "form-action 'none'",
  ].join("; "),
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "cache-control": "no-store", // unpublish/update must apply at once
};

export function createPublisher(dir: string, store: PublishStore) {
  mkdirSync(dir, { recursive: true });
  // Ids come from the store, never straight from a request, so this can't escape.
  const fileOf = (id: string) => join(dir, `${id}.html`);
  const find = (folder: string, p: ContentPointer) =>
    store
      .list()
      .find((x) => x.folder === folder && x.path === p.path && x.mediaType === p.mediaType);

  return {
    list: () => store.list(),

    /** Publish, or replace the snapshot behind the existing URL. */
    async publish(folder: string, pointer: ContentPointer, html: Buffer): Promise<PublishedPage> {
      if (!CONTENT_TYPES[pointer.mediaType].publishable)
        throw new Error("This content type can't be published.");
      if (!html.length) throw new Error("The page is empty.");
      const tmp = join(dir, `.${randomUUID()}.tmp`);
      await writeFile(tmp, html);
      // Sync from here on: two concurrent first publishes must share one id.
      const now = Date.now();
      const prior = find(folder, pointer);
      const page: PublishedPage = {
        id: prior?.id ?? randomBytes(16).toString("base64url"),
        folder,
        path: pointer.path,
        mediaType: pointer.mediaType,
        createdAt: prior?.createdAt ?? now,
        updatedAt: now,
      };
      renameSync(tmp, fileOf(page.id));
      store.upsert(page);
      return page;
    },

    /** Kills the URL for good: publishing again mints a new one. */
    async unpublish(id: string): Promise<void> {
      if (!store.get(id)) return;
      store.remove(id);
      await rm(fileOf(id), { force: true });
    },

    async load(id: string): Promise<Buffer | null> {
      if (!store.get(id)) return null;
      return readFile(fileOf(id)).catch(() => null);
    },
  };
}
