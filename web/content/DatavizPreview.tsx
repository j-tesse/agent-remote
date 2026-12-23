import { useCallback, useEffect, useRef, useState } from "react";
import type { ContentViewProps } from "./index";
import { vizPage } from "../../shared/content";
import { fetchPage, inlinePage } from "./learn/inline";
import { scrollBootstrap, useScrollKeep } from "./learn/scrollKeep";
import { downloadHtml, exportFileName } from "./learn/exportHtml";
import { ShareButton } from "./ShareButton";
import { isVizReady, vizBootstrap, vizMessage, type VizPayload } from "./dataviz/bridge";

/** `/api/dataviz` response (server/dataviz.ts `VizResult`). */
type VizResult =
  | { ok: true; text: string; at: number; ms: number; cached: boolean; stderr: string }
  | { ok: false; error: string; stderr: string; at: number };

const q = encodeURIComponent;

async function loadData(folder: string, dir: string, force: boolean): Promise<VizResult> {
  const r = await fetch(`/api/dataviz?cwd=${q(folder)}&path=${q(dir)}${force ? "&force=1" : ""}`);
  const body = (await r.json()) as VizResult & { message?: string };
  if (!r.ok) return { ok: false, error: body.message ?? "Couldn't run the data script.", stderr: "", at: Date.now() };
  return body;
}

/** Live preview of a co-create data dashboard: the folder's page in a sandboxed
 * iframe, fed its data script's stdout over postMessage (a data refresh never
 * reloads the page; a page edit does, keeping scroll). */
export function DatavizPreview({ client, sessionId, folder, pointer }: ContentViewProps) {
  const page = vizPage(pointer.path);
  const [doc, setDoc] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [result, setResult] = useState<VizResult | null>(null);
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Last good payload: what a (re)loaded frame is sent, and what stays shown on error.
  const data = useRef<VizPayload | null>(null);
  const pageSeq = useRef(0);
  const dataSeq = useRef(0);

  useScrollKeep(frameRef, sessionId);

  const push = () => {
    const win = frameRef.current?.contentWindow;
    if (win && data.current) win.postMessage(vizMessage(data.current), "*");
  };

  const refreshData = useCallback(
    (force = false) => {
      const n = ++dataSeq.current;
      setRunning(true);
      loadData(folder, pointer.path, force)
        .catch((err: unknown): VizResult => ({ ok: false, error: (err as Error).message, stderr: "", at: Date.now() }))
        .then((r) => {
          if (n !== dataSeq.current) return;
          setRunning(false);
          setResult(r);
          if (!r.ok) return;
          data.current = { text: r.text, at: r.at };
          push();
        });
    },
    [folder, pointer.path],
  );

  const refreshPage = useCallback(() => {
    const n = ++pageSeq.current;
    const pagePointer = { mediaType: pointer.mediaType, path: page };
    fetchPage(folder, page)
      .then((html) =>
        inlinePage(html, folder, pagePointer, { bootstrap: `${scrollBootstrap()}\n${vizBootstrap()}` }),
      )
      .then((out) => {
        if (n !== pageSeq.current) return;
        // Same string → React leaves srcDoc alone, so a data-only change doesn't reload.
        setDoc(out);
        setPageError(null);
      })
      .catch((err: unknown) => n === pageSeq.current && setPageError((err as Error).message));
  }, [folder, page, pointer.mediaType]);

  useEffect(() => {
    refreshPage();
    refreshData();
    return client.onContent(sessionId, () => {
      refreshPage();
      refreshData();
    });
  }, [client, sessionId, refreshPage, refreshData]);

  // A (re)loaded page asks for the data once its bridge is listening.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source && e.source === frameRef.current?.contentWindow && isVizReady(e.data)) push();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // The data is baked in: the result opens anywhere, as of this run.
  const buildStandalone = async () =>
    inlinePage(await fetchPage(folder, page), folder, { mediaType: pointer.mediaType, path: page }, {
      bootstrap: vizBootstrap(data.current ?? { text: "", at: Date.now() }),
    });

  const onExport = () => {
    setExporting(true);
    buildStandalone()
      .then((html) => downloadHtml(html, exportFileName(pointer.path)))
      .catch((err: unknown) => setPageError((err as Error).message))
      .finally(() => setExporting(false));
  };

  const status = running
    ? "Running…"
    : result?.ok
      ? `${result.cached ? "cached" : `${result.ms} ms`} · ${new Date(result.at).toLocaleTimeString()}`
      : result
        ? "Script failed"
        : "";

  return (
    <div className="cocreate-preview">
      <div className="cocreate-preview-head">
        <span className="cocreate-preview-path" title={pointer.path}>
          {pointer.path}/
        </span>
        <span className={`cocreate-viz-status ${result && !result.ok ? "error" : ""}`}>{status}</span>
        <div className="cocreate-modes">
          <button
            className="cocreate-mode"
            disabled={running}
            title="Rerun the data script (ignores the cache)"
            onClick={() => refreshData(true)}
          >
            Rerun
          </button>
          <button
            className="cocreate-mode"
            disabled={exporting || doc === null}
            title="Download as one standalone .html file with the current data baked in"
            onClick={onExport}
          >
            {exporting ? "Exporting…" : "Export"}
          </button>
          <ShareButton
            folder={folder}
            pointer={pointer}
            // Never publish a dashboard without its data.
            disabled={doc === null || !data.current}
            build={buildStandalone}
            note="The data script's full output is embedded in the page, including fields it doesn't display."
          />
        </div>
      </div>
      {result && !result.ok && (
        <details className="cocreate-viz-error">
          <summary>{result.error}</summary>
          {result.stderr && <pre>{result.stderr}</pre>}
        </details>
      )}
      <div className="cocreate-preview-body cocreate-learn-body">
        {pageError ? (
          <div className="empty-state">{pageError}</div>
        ) : doc === null ? (
          <div className="empty-state">Loading…</div>
        ) : (
          <iframe
            ref={frameRef}
            className="cocreate-learn-frame"
            title={pointer.path}
            // No allow-same-origin: page scripts run in an opaque origin.
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            srcDoc={doc}
          />
        )}
      </div>
    </div>
  );
}
