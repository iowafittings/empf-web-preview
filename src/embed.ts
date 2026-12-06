export const IS_EMBED = new URLSearchParams(window.location.search).get("embed") === "1";

const HAS_PARENT = window.parent !== window;

export type EmbedMessage =
  | { type: "empf-preview:resize"; height: number }
  | { type: "empf-preview:loaded"; fileName: string; objects: number }
  | { type: "empf-preview:error"; message: string };

/** Post a message to the embedding page (same origin only). No-op when not framed. */
export function postToParent(message: EmbedMessage) {
  if (!IS_EMBED || !HAS_PARENT) {
    return;
  }
  window.parent.postMessage(message, window.location.origin);
}

/**
 * In embed mode: stop the document scrolling internally and report the
 * content height to the parent on load and on every size change.
 */
export function startEmbedAutoHeight(root: HTMLElement) {
  if (!IS_EMBED) {
    return;
  }
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  if (!HAS_PARENT) {
    return;
  }
  let frame = 0;
  let last = -1;
  const report = () => {
    frame = 0;
    const height = Math.ceil(root.scrollHeight);
    if (height !== last) {
      last = height;
      postToParent({ type: "empf-preview:resize", height });
    }
  };
  const schedule = () => {
    if (!frame) {
      frame = requestAnimationFrame(report);
    }
  };
  new ResizeObserver(schedule).observe(root);
  schedule();
}
