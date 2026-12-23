import { useEffect, useState } from "react";
import type { ContentPointer, PublishedPage } from "../../shared/content";
import { writeClipboard } from "../clipboard";
import { findPublished, publicUrl, publish, unpublish } from "../published";
import { relativeTime } from "../time";

/** Preview-header button + dialog that makes an artifact public. Publishing is a
 * snapshot: later edits stay private until "Update". */
export function ShareButton({
  folder,
  pointer,
  disabled,
  build,
  note,
}: {
  folder: string;
  pointer: ContentPointer;
  /** Nothing to publish (yet); an existing link can still be managed. */
  disabled: boolean;
  /** The page as one standalone document. */
  build: () => Promise<string>;
  /** Extra warning about what becomes public. */
  note?: string;
}) {
  const [page, setPage] = useState<PublishedPage | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // Re-read on open: another tab or Settings may have changed it.
  useEffect(() => {
    let live = true;
    findPublished(folder, pointer)
      .then((p) => live && setPage(p))
      .catch((err: unknown) => live && setError((err as Error).message));
    return () => {
      live = false;
    };
  }, [folder, pointer.path, pointer.mediaType, open]);

  const run = (op: () => Promise<PublishedPage | null>, done: string) => {
    setBusy(true);
    setError(null);
    setStatus(null);
    op()
      .then((p) => {
        setPage(p);
        setStatus(done);
      })
      .catch((err: unknown) => setError((err as Error).message))
      .finally(() => setBusy(false));
  };
  const onPublish = () =>
    run(async () => publish(folder, pointer, await build()), page ? "Updated." : "Published.");

  const url = page && publicUrl(page.id);
  const close = () => setOpen(false);

  return (
    <>
      <button
        className={`cocreate-mode ${page ? "active" : ""}`}
        disabled={disabled && !page}
        title={page ? "Public — anyone with the link can open it" : "Make public with a shareable link"}
        onClick={() => {
          setStatus(null);
          setError(null);
          setOpen(true);
        }}
      >
        {page ? "Public" : "Share"}
      </button>
      {open && (
        <div className="resume-overlay" onClick={close}>
          <div
            className="resume-dialog share-dialog"
            role="dialog"
            aria-label="Share"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && close()}
          >
            <div className="resume-dialog-head">
              <span>{page ? "Public page" : "Make public"}</span>
              <button className="resume-dialog-close" aria-label="Close" autoFocus onClick={close}>
                ×
              </button>
            </div>
            <div className="resume-dialog-body">
              <p className="settings-note">
                {page
                  ? `Anyone with this link can open the page, no login needed. Published ${ago(page.updatedAt)}; later edits stay private until you update.`
                  : "Publishes the page as it is now. Anyone with the link can open it, no login needed. Later edits stay private until you update."}
              </p>
              {note && <p className="settings-note">{note}</p>}
              {url && (
                <div className="share-url">
                  <input
                    className="login-input"
                    readOnly
                    aria-label="Public link"
                    value={url}
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    className="settings-logout"
                    onClick={() =>
                      void writeClipboard(url).then((ok) =>
                        setStatus(ok ? "Link copied." : "Couldn't copy — select the link instead."),
                      )
                    }
                  >
                    Copy
                  </button>
                  <a className="settings-logout" href={url} target="_blank" rel="noopener noreferrer">
                    Open
                  </a>
                </div>
              )}
              {error && <p className="login-error">{error}</p>}
              {status && <p className="login-message">{status}</p>}
              <div className="settings-actions">
                <button className="login-submit" disabled={busy || disabled} onClick={onPublish}>
                  {busy ? "Working…" : page ? "Update" : "Make public"}
                </button>
                {page && (
                  <button
                    className="settings-logout"
                    disabled={busy}
                    title="The link stops working; publishing again creates a new one"
                    onClick={() => run(() => unpublish(page.id).then(() => null), "No longer public.")}
                  >
                    Unpublish
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const ago = (ts: number) => {
  const t = relativeTime(ts);
  return t === "just now" ? t : `${t} ago`;
};
