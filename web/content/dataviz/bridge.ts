// Host ↔ dashboard page bridge. The frame is sandboxed (opaque origin, no API
// access), so the data script's output is pushed in via postMessage and exposed
// to the page as `viz.onData(cb)` — a refresh never reloads the page.

export interface VizPayload {
  text: string;
  at: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function isVizReady(data: unknown): boolean {
  return isObj(data) && data.vizReady === true;
}

/** Message carrying one data payload into the frame. */
export const vizMessage = (p: VizPayload) => ({ vizData: { text: p.text, at: p.at } });

/** Script injected first into the page's <head>. `initial` bakes data in (export). */
export function vizBootstrap(initial?: VizPayload): string {
  const baked = initial ? JSON.stringify(vizMessage(initial).vizData) : "null";
  // inlinePage escapes `</script` in it, so baked data can't close the element.
  return `(function () {
  var w = window, P = w.parent, subs = [], cur = null;
  function deliver(raw) {
    var json = null;
    try { json = JSON.parse(raw.text); } catch (e) {}
    cur = { text: raw.text, json: json, at: raw.at };
    w.viz.data = cur;
    subs.slice().forEach(function (fn) { call(fn); });
  }
  function call(fn) {
    try { fn(cur); } catch (e) { console.error(e); }
  }
  w.viz = {
    data: null,
    onData: function (fn) {
      subs.push(fn);
      // Page scripts run after data may already have landed: replay it.
      if (cur) call(fn);
      return function () { subs = subs.filter(function (f) { return f !== fn; }); };
    }
  };
  var baked = ${baked};
  if (baked) deliver(baked);
  if (!P || P === w) return;
  w.addEventListener("message", function (e) {
    if (e.source !== P) return;
    var d = e.data && e.data.vizData;
    if (d && typeof d.text === "string") deliver(d);
  });
  P.postMessage({ vizReady: true }, "*");
})();`;
}
