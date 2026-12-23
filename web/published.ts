// Client half of public artifacts (server/publish.ts).
import { MAX_PUBLISH_BYTES, type ContentPointer, type PublishedPage } from "../shared/content";

const q = encodeURIComponent;

/** On the origin the app is open at — the server can't know its public name. */
export const publicUrl = (id: string) => `${location.origin}/p/${id}`;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = (await r.json().catch(() => ({}))) as T & { message?: string };
  if (!r.ok) throw new Error(body.message ?? "Request failed.");
  return body;
}

export const listPublished = () => call<PublishedPage[]>("/api/published");

export async function findPublished(folder: string, p: ContentPointer): Promise<PublishedPage | null> {
  const all = await listPublished();
  return (
    all.find((x) => x.folder === folder && x.path === p.path && x.mediaType === p.mediaType) ?? null
  );
}

export async function publish(folder: string, p: ContentPointer, html: string): Promise<PublishedPage> {
  const body = new Blob([html], { type: "text/html" });
  if (body.size > MAX_PUBLISH_BYTES)
    throw new Error(`Page is too large to publish (max ${MAX_PUBLISH_BYTES / 1024 / 1024} MB).`);
  return call(`/api/published?cwd=${q(folder)}&path=${q(p.path)}&type=${q(p.mediaType)}`, {
    method: "PUT",
    body,
  });
}

export const unpublish = (id: string) =>
  call<{ ok: true }>(`/api/published?id=${q(id)}`, { method: "DELETE" });
