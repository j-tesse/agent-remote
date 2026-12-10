// System-prompt framing every chat session gets (via the generic
// SessionOptions.appendSystemPrompt), composed with a caller's own (PR agent) and
// co-create's. Harness-agnostic: adapters only see one string.

/** Teaches the agent the one interface for showing media: a markdown image. */
export const MEDIA_FRAMING =
  "The user reads this session in a web UI that renders Markdown. To show them an image " +
  "or short video (png, jpg, gif, webp, mp4, webm), save it inside the workspace folder " +
  "and write ![description](relative/path.png) in your reply. Remote URLs and files " +
  "outside the workspace are not displayed.";

export function sessionFraming(o: {
  chat: boolean;
  /** Adapter declares `appendsSystemPrompt`. */
  appends: boolean;
  caller?: string;
  content?: string;
}): string | undefined {
  if (!o.chat || !o.appends) return undefined;
  return [MEDIA_FRAMING, o.caller, o.content].filter(Boolean).join("\n\n");
}
