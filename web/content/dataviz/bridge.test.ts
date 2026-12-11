import { describe, expect, it } from "vitest";
import { isVizReady, vizBootstrap, vizMessage } from "./bridge";

type Listener = (e: { source: unknown; data: unknown }) => void;

/** Run the bootstrap against a fake frame window; returns it + the parent's inbox. */
function boot(src: string, framed = true) {
  const sent: unknown[] = [];
  const listeners: Listener[] = [];
  const parent = { postMessage: (m: unknown) => sent.push(m) };
  const win: Record<string, unknown> = {
    addEventListener: (_t: string, fn: Listener) => listeners.push(fn),
  };
  win.parent = framed ? parent : win;
  new Function("window", "console", src)(win, { error() {} });
  const viz = win.viz as {
    data: unknown;
    onData: (fn: (d: { text: string; json: unknown; at: number }) => void) => () => void;
  };
  const deliver = (data: unknown, source: unknown = parent) =>
    listeners.forEach((fn) => fn({ source, data }));
  return { viz, sent, deliver };
}

describe("viz bridge", () => {
  it("announces readiness to the parent", () => {
    const { sent } = boot(vizBootstrap());
    expect(sent.some(isVizReady)).toBe(true);
  });

  it("delivers parsed data to subscribers, replaying the latest to late ones", () => {
    const { viz, deliver } = boot(vizBootstrap());
    const seen: unknown[] = [];
    viz.onData((d) => seen.push(d.json));
    deliver(vizMessage({ text: '{"n":1}', at: 5 }));
    expect(seen).toEqual([{ n: 1 }]);
    const late: unknown[] = [];
    viz.onData((d) => late.push(d.json));
    expect(late).toEqual([{ n: 1 }]);
    deliver(vizMessage({ text: "not json", at: 6 }));
    expect(seen).toEqual([{ n: 1 }, null]);
    expect(viz.data).toMatchObject({ text: "not json", at: 6 });
  });

  it("ignores messages from anyone but the parent", () => {
    const { viz, deliver } = boot(vizBootstrap());
    deliver(vizMessage({ text: "1", at: 1 }), {});
    expect(viz.data).toBeNull();
  });

  it("bakes data in for an export, and works unframed", () => {
    const { viz, sent } = boot(vizBootstrap({ text: '[1,2]', at: 9 }), false);
    const seen: unknown[] = [];
    const off = viz.onData((d) => seen.push(d.json));
    expect(seen).toEqual([[1, 2]]);
    expect(sent).toEqual([]);
    off();
  });
});
