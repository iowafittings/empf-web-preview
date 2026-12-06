import {
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  EmpfCanvas,
  EmpfObject,
  EmpfPreview,
  bytesLabel,
  e1UnitsToMm,
  inkModeLabels,
  parseEmpfFile,
  timestampLabel,
} from "./empf";
import { IS_EMBED, postToParent } from "./embed";

type LoadState =
  | { status: "idle" }
  | { status: "loading"; fileName: string }
  | { status: "loaded"; preview: EmpfPreview }
  | { status: "error"; fileName?: string; message: string };

type EmpfCanvasInfo = NonNullable<
  NonNullable<EmpfPreview["projectInfo"]>["canvases"]
>[number];

const GITHUB_REPO_URL = "https://github.com/Davidobot/empf-web-preview";
const GITHUB_REPO_API_URL = "https://api.github.com/repos/Davidobot/empf-web-preview";
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 12;
const PREVIEW_MAX_WIDTH = 1280;
const PREVIEW_PADDING = 32;
const TOOLBAR_ZOOM_STEP = 1.2;
const WHEEL_ZOOM_SENSITIVITY = 0.0013;
const WHEEL_ZOOM_EXPONENT_LIMIT = 0.45;

type ViewState = { zoom: number; x: number; y: number };
type ZoomAnchor = { clientX: number; clientY: number };

export default function Home() {
  const [loadState, setLoadState] = useState<LoadState>({ status: "idle" });
  const [activeCanvasIndex, setActiveCanvasIndex] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  async function openFile(file: File | null | undefined) {
    if (!file) {
      return;
    }

    setLoadState({ status: "loading", fileName: file.name });
    setActiveCanvasIndex(0);
    try {
      const preview = await parseEmpfFile(file);
      setLoadState({ status: "loaded", preview });
    } catch (error) {
      setLoadState({
        status: "error",
        fileName: file.name,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const src = params.get("src");
    if (!src) {
      return;
    }
    const fallbackName = "project.empf";
    let cancelled = false;

    async function loadFromUrl(source: string) {
      const lastSegment = (() => {
        try {
          const last = new URL(source, window.location.href).pathname.split("/").filter(Boolean).pop();
          return last ? decodeURIComponent(last) : "";
        } catch {
          return "";
        }
      })();
      const fileName = params.get("name") || lastSegment || fallbackName;

      let url: URL;
      try {
        url = new URL(source, window.location.href);
      } catch {
        setLoadState({ status: "error", fileName, message: "Invalid src URL." });
        return;
      }
      if (url.origin !== window.location.origin) {
        setLoadState({
          status: "error",
          fileName,
          message: "Cross-origin src URLs are not allowed; use a same-origin or relative URL.",
        });
        return;
      }

      setLoadState({ status: "loading", fileName });
      try {
        const response = await fetch(url.href, { credentials: "same-origin" });
        if (!response.ok) {
          throw new Error(`Could not load ${fileName}: HTTP ${response.status} ${response.statusText}`.trim());
        }
        const blob = await response.blob();
        if (!cancelled) {
          await openFile(new File([blob], fileName));
        }
      } catch (error) {
        if (!cancelled) {
          setLoadState({
            status: "error",
            fileName,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    void loadFromUrl(src);
    return () => {
      cancelled = true;
    };
  }, []);

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    void openFile(event.target.files?.[0]);
    event.target.value = "";
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(true);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    void openFile(event.dataTransfer.files?.[0]);
  }

  useEffect(() => {
    if (loadState.status === "loaded" && loadState.preview.status !== "ready") {
      postToParent({ type: "empf-preview:error", message: loadState.preview.message });
    } else if (loadState.status === "loaded") {
      postToParent({
        type: "empf-preview:loaded",
        fileName: loadState.preview.fileName,
        objects: loadState.preview.canvases.reduce((total, canvas) => total + canvas.objects.length, 0),
      });
    } else if (loadState.status === "error") {
      postToParent({ type: "empf-preview:error", message: loadState.message });
    }
  }, [loadState]);

  const preview = loadState.status === "loaded" ? loadState.preview : null;
  const activeCanvas = preview?.canvases[activeCanvasIndex] ?? null;
  const activeCanvasInfo = preview?.projectInfo?.canvases?.[activeCanvasIndex] ?? preview?.projectInfo?.canvases?.[0] ?? null;

  return (
    <main className={IS_EMBED ? "bg-[#f7f8fa] text-[#1f2833]" : "min-h-screen bg-[#f7f8fa] text-[#1f2833]"}>
      <div className={IS_EMBED
        ? "mx-auto flex w-full max-w-[1680px] flex-col px-2 py-2"
        : "mx-auto flex min-h-screen w-full max-w-[1680px] flex-col px-4 py-4 sm:px-6 lg:px-8"}>
        {!IS_EMBED ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d7dde3] pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-normal text-[#18212b] sm:text-3xl">
              EMPF Preview
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex h-10 cursor-pointer items-center justify-center rounded-md bg-[#0d6f63] px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-[#095c52] focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0d6f63]">
              <input
                className="sr-only"
                type="file"
                accept=".empf,application/zip"
                onChange={onFileChange}
              />
              Open EMPF
            </label>
            <GitHubStarButton />
          </div>
        </header>
        ) : null}

        <section className={IS_EMBED
          ? "grid flex-1 gap-2 lg:grid-cols-[minmax(0,1fr)_340px]"
          : "grid flex-1 gap-4 py-4 lg:grid-cols-[minmax(0,1fr)_390px]"}>
          <div className={IS_EMBED ? "flex min-h-[420px] flex-col gap-2" : "flex min-h-[620px] flex-col gap-4"}>
            <div
              className={[
                IS_EMBED ? "relative flex min-h-[380px] flex-1 items-center justify-center overflow-hidden rounded-md border border-[#d7dde3] bg-white p-3 shadow-sm" : "relative flex min-h-[420px] flex-1 items-center justify-center overflow-hidden rounded-md border border-[#d7dde3] bg-white p-3 shadow-sm",
                isDragging ? "border-[#0d6f63] ring-2 ring-[#0d6f63]/25" : "",
              ].join(" ")}
              onDragOver={onDragOver}
              onDragLeave={() => setIsDragging(false)}
              onDrop={onDrop}
            >
              {activeCanvas && activeCanvasInfo ? (
                <CanvasPreview canvas={activeCanvas} canvasInfo={activeCanvasInfo} />
              ) : (
                <EmptyPreview loadState={loadState} />
              )}
            </div>

            {preview && preview.canvases.length > 1 ? (
              <nav className="flex flex-wrap gap-2">
                {preview.canvases.map((canvas, index) => (
                  <button
                    className={[
                      "h-9 rounded-md border px-3 text-sm font-medium transition",
                      activeCanvasIndex === index
                        ? "border-[#0d6f63] bg-[#dff2ec] text-[#073e37]"
                        : "border-[#d7dde3] bg-white text-[#42505c] hover:bg-[#eef2f5]",
                    ].join(" ")}
                    key={canvas.fileName}
                    onClick={() => setActiveCanvasIndex(index)}
                    type="button"
                  >
                    Canvas {index + 1}
                  </button>
                ))}
              </nav>
            ) : null}
          </div>

          <aside className={IS_EMBED ? "flex flex-col gap-2" : "flex min-h-[620px] flex-col gap-4"}>
            <StatusPanel loadState={loadState} />
            {preview ? (
              <>
                <ProjectPanel preview={preview} />
                <LayerPanel canvas={activeCanvas} />
                <ArchivePanel preview={preview} />
              </>
            ) : null}
          </aside>
        </section>
      </div>
    </main>
  );
}

function GitHubStarButton() {
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadStars() {
      try {
        const response = await fetch(GITHUB_REPO_API_URL, {
          headers: { Accept: "application/vnd.github+json" },
          signal: controller.signal,
        });
        if (!response.ok) {
          return;
        }
        const data = await response.json() as { stargazers_count?: unknown };
        if (typeof data.stargazers_count === "number") {
          setStars(data.stargazers_count);
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      }
    }

    void loadStars();
    return () => controller.abort();
  }, []);

  const starCount = stars === null
    ? "..."
    : new Intl.NumberFormat("en", {
      maximumFractionDigits: 1,
      notation: stars >= 1000 ? "compact" : "standard",
    }).format(stars);

  return (
    <a
      aria-label="Star Davidobot/empf-web-preview on GitHub"
      className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-[#d7dde3] bg-white px-3 text-sm font-medium text-[#18212b] shadow-sm transition hover:bg-[#eef2f5] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[#0d6f63]"
      href={GITHUB_REPO_URL}
      rel="noreferrer"
      target="_blank"
      title="Star Davidobot/empf-web-preview on GitHub"
    >
      <svg
        aria-hidden="true"
        className="h-4 w-4"
        fill="currentColor"
        viewBox="0 0 16 16"
      >
        <path d="M8 0C3.58 0 0 3.64 0 8.13c0 3.59 2.29 6.63 5.47 7.7.4.08.55-.18.55-.39v-1.39c-2.23.49-2.7-1.09-2.7-1.09-.36-.94-.89-1.19-.89-1.19-.73-.5.06-.49.06-.49.81.06 1.24.85 1.24.85.72 1.25 1.89.89 2.35.68.07-.53.28-.89.51-1.09-1.78-.21-3.64-.91-3.64-4.02 0-.89.31-1.61.83-2.18-.08-.21-.36-1.03.08-2.15 0 0 .68-.22 2.2.83A7.48 7.48 0 0 1 8 3.89c.68 0 1.36.09 2 .27 1.52-1.05 2.2-.83 2.2-.83.44 1.12.16 1.94.08 2.15.52.57.83 1.29.83 2.18 0 3.12-1.87 3.81-3.65 4.01.29.25.54.75.54 1.52v2.25c0 .21.15.47.55.39A8.07 8.07 0 0 0 16 8.13C16 3.64 12.42 0 8 0Z" />
      </svg>
      <svg
        aria-hidden="true"
        className="h-4 w-4 text-[#d8a400]"
        fill="currentColor"
        viewBox="0 0 20 20"
      >
        <path d="m10 1.6 2.55 5.17 5.7.83-4.13 4.02.98 5.68L10 14.62 4.9 17.3l.98-5.68L1.75 7.6l5.7-.83L10 1.6Z" />
      </svg>
      <span className="min-w-5 text-right tabular-nums">{starCount}</span>
    </a>
  );
}

function EmptyPreview({ loadState }: { loadState: LoadState }) {
  let title = "Open a file";
  let detail = "Drop an .empf here";

  if (loadState.status === "loading") {
    title = `Opening ${loadState.fileName}`;
    detail = "Parsing archive data";
  } else if (loadState.status === "error") {
    title = "Preview unavailable";
    detail = loadState.message;
  } else if (loadState.status === "loaded" && loadState.preview.status === "encrypted") {
    title = "Encrypted Studio export";
    detail = "eufyMake wrapper parsed";
  } else if (loadState.status === "loaded") {
    title = "Preview unavailable";
    detail = loadState.preview.message;
  }

  return (
    <div className="grid w-full max-w-3xl gap-5 md:grid-cols-[minmax(220px,0.8fr)_1fr]">
      <div className="relative aspect-[656/823] overflow-hidden rounded-md border border-[#c8d0d8] bg-[#e9edf1] shadow-inner">
        <div className="absolute inset-4 rounded-sm border border-dashed border-[#7a8591]" />
        <div className="absolute left-[22%] top-[18%] h-[24%] w-[42%] rotate-[-7deg] rounded-sm bg-[#0d6f63]/18 ring-1 ring-[#0d6f63]/30" />
        <div className="absolute bottom-[20%] right-[16%] h-[18%] w-[34%] rotate-[9deg] rounded-sm bg-[#bf533d]/18 ring-1 ring-[#bf533d]/30" />
        <div className="absolute inset-x-0 bottom-0 h-2 bg-[#d9b44a]" />
      </div>
      <div className="flex flex-col justify-center">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-[#5f6b76]">
          {title}
        </p>
        <p className="mt-3 max-w-sm text-4xl font-semibold tracking-normal text-[#18212b]">
          {detail}
        </p>
      </div>
    </div>
  );
}

function CanvasPreview({
  canvas,
  canvasInfo,
}: {
  canvas: EmpfCanvas;
  canvasInfo: EmpfCanvasInfo;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const [view, setView] = useState<ViewState>({ zoom: 1, x: 0, y: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 960, height: 620 });
  const printParam = parsePrintParam(canvasInfo.print_param);
  const width = canvasInfo.base_map_width || printParam?.format_size_w || 656;
  const height = canvasInfo.base_map_height || printParam?.format_size_h || 823;
  const background = printParam?.color || "#ffffff";
  const rawBaseMap = canvasInfo.base_map || printParam?.cavas_map;
  // In embed mode never load remote background images (no third-party requests).
  const baseMap = IS_EMBED && rawBaseMap && !rawBaseMap.startsWith("data:") ? undefined : rawBaseMap;
  const visibleObjects = canvas.objects.filter((object) => object.visible !== false);
  const fittedSize = getPreviewFitSize(width, height, viewportSize);
  const zoomedSize = {
    width: fittedSize.width * view.zoom,
    height: fittedSize.height * view.zoom,
  };

  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 });
    dragRef.current = null;
  }, [canvas.fileName]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }
    const observedElement = element;

    function updateViewportSize() {
      setViewportSize({
        width: observedElement.clientWidth,
        height: observedElement.clientHeight,
      });
    }

    updateViewportSize();
    const observer = new ResizeObserver(updateViewportSize);
    observer.observe(observedElement);
    return () => observer.disconnect();
  }, []);

  function zoomBy(factor: number, anchor?: ZoomAnchor) {
    const viewport = viewportRef.current;
    setView((current) => getAnchoredZoomView(current, current.zoom * factor, viewport, anchor));
  }

  function resetView() {
    dragRef.current = null;
    setView({ zoom: 1, x: 0, y: 0 });
  }

  // Native non-passive listener so preventDefault works (React registers wheel as passive).
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) {
      return;
    }
    function onWheel(event: WheelEvent) {
      if (event.target instanceof Element && event.target.closest("[data-wheel-ignore]")) {
        return;
      }
      // Embed mode: plain wheel scrolls the parent page; only Ctrl/Meta+wheel
      // (including trackpad pinch, delivered as ctrlKey wheel) zooms.
      if (IS_EMBED && !event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const deltaY = normalizeWheelDeltaY(event, viewportSize.height);
      const exponent = clamp(
        -deltaY * WHEEL_ZOOM_SENSITIVITY,
        -WHEEL_ZOOM_EXPONENT_LIMIT,
        WHEEL_ZOOM_EXPONENT_LIMIT,
      );
      zoomBy(Math.exp(exponent), {
        clientX: event.clientX,
        clientY: event.clientY,
      });
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [viewportSize.height]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y,
    };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    setView((current) => ({
      ...current,
      x: drag.originX + event.clientX - drag.startX,
      y: drag.originY + event.clientY - drag.startY,
    }));
  }

  function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  }

  return (
    <div
      data-testid="preview-viewport"
      className={[
        "absolute inset-3 flex touch-none items-center justify-center overflow-hidden rounded-md bg-[#f4f6f8]",
        dragRef.current ? "cursor-grabbing" : "cursor-grab",
      ].join(" ")}
      onDoubleClick={resetView}
      onPointerCancel={onPointerEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      ref={viewportRef}
    >
      <div
        className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-md border border-[#c8d0d8] bg-white/95 p-1 shadow-sm"
        data-wheel-ignore
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          className="h-8 w-8 rounded-sm text-base font-semibold text-[#18212b] transition hover:bg-[#eef2f5]"
          onClick={() => zoomBy(1 / TOOLBAR_ZOOM_STEP)}
          title="Zoom out"
          type="button"
        >
          -
        </button>
        <span className="min-w-14 text-center text-xs font-semibold text-[#42505c]">
          {Math.round(view.zoom * 100)}%
        </span>
        <button
          className="h-8 w-8 rounded-sm text-base font-semibold text-[#18212b] transition hover:bg-[#eef2f5]"
          onClick={() => zoomBy(TOOLBAR_ZOOM_STEP)}
          title="Zoom in"
          type="button"
        >
          +
        </button>
        <button
          className="h-8 rounded-sm px-2 text-xs font-semibold text-[#42505c] transition hover:bg-[#eef2f5]"
          onClick={resetView}
          title="Reset view"
          type="button"
        >
          Reset
        </button>
      </div>
      {IS_EMBED ? (
        <div className="pointer-events-none absolute bottom-2 left-2 z-10 rounded-md bg-white/90 px-2 py-1 text-xs font-medium text-[#42505c] shadow-sm">
          Ctrl + scroll to zoom
        </div>
      ) : null}
      <div
        data-testid="preview-board"
        className="relative shrink-0 overflow-hidden rounded-md border border-[#b9c2cc] bg-white shadow-[0_18px_50px_rgba(31,40,51,0.16)] will-change-[height,transform,width]"
        style={{
          backgroundColor: background,
          boxSizing: "border-box",
          height: `${zoomedSize.height}px`,
          transform: `translate(${view.x}px, ${view.y}px)`,
          transformOrigin: "center",
          width: `${zoomedSize.width}px`,
        }}
      >
        {baseMap ? (
          <img
            alt=""
            className="absolute inset-0 h-full w-full select-none object-fill"
            decoding="async"
            draggable={false}
            src={baseMap}
          />
        ) : (
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(31,40,51,0.08)_1px,transparent_1px),linear-gradient(rgba(31,40,51,0.08)_1px,transparent_1px)] bg-[size:32px_32px]" />
        )}

        {visibleObjects.map((object, index) => (
          <CanvasObjectView
            baseHeight={height}
            baseWidth={width}
            key={object.id ?? `${object.type}-${index}`}
            object={object}
          />
        ))}

        <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-black/10" />
      </div>
    </div>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getAnchoredZoomView(
  current: ViewState,
  nextZoom: number,
  viewport: HTMLDivElement | null,
  anchor?: ZoomAnchor,
): ViewState {
  const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  if (zoom === current.zoom) {
    return current;
  }

  if (!viewport) {
    return { ...current, zoom };
  }

  const rect = viewport.getBoundingClientRect();
  const anchorX = anchor ? anchor.clientX - rect.left - rect.width / 2 : 0;
  const anchorY = anchor ? anchor.clientY - rect.top - rect.height / 2 : 0;
  const zoomFactor = zoom / current.zoom;

  return {
    zoom,
    x: anchorX - (anchorX - current.x) * zoomFactor,
    y: anchorY - (anchorY - current.y) * zoomFactor,
  };
}

function normalizeWheelDeltaY(
  event: Pick<WheelEvent, "deltaMode" | "deltaY">,
  viewportHeight: number,
) {
  if (event.deltaMode === 1) {
    return event.deltaY * 16;
  }
  if (event.deltaMode === 2) {
    return event.deltaY * viewportHeight;
  }
  return event.deltaY;
}

function getPreviewFitSize(
  baseWidth: number,
  baseHeight: number,
  viewportSize: { width: number; height: number },
) {
  const aspectRatio = Math.max(1, baseWidth) / Math.max(1, baseHeight);
  const availableWidth = Math.max(240, viewportSize.width - PREVIEW_PADDING);
  const availableHeight = Math.max(240, viewportSize.height - PREVIEW_PADDING);
  let width = Math.min(PREVIEW_MAX_WIDTH, availableWidth);
  let height = width / aspectRatio;

  if (height > availableHeight) {
    height = availableHeight;
    width = height * aspectRatio;
  }

  return { width, height };
}

function parseCssColor(value: string): [number, number, number, number] | null {
  const v = value.trim().toLowerCase();
  if (v === "white") return [255, 255, 255, 1];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as [number, number, number, number];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.every((n) => !Number.isNaN(n))) {
      return [parts[0], parts[1], parts[2], parts[3] ?? 1];
    }
  }
  return null;
}

function isVisibleColor(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  const v = value.trim().toLowerCase();
  if (v === "transparent" || v === "none") return false;
  const parsed = parseCssColor(v);
  return !parsed || parsed[3] > 0;
}

function isNearWhite(value: string) {
  const parsed = parseCssColor(value);
  return !!parsed && parsed[3] > 0.5 && parsed[0] >= 240 && parsed[1] >= 240 && parsed[2] >= 240;
}

function CanvasObjectView({
  baseHeight,
  baseWidth,
  object,
}: {
  baseHeight: number;
  baseWidth: number;
  object: EmpfObject;
}) {
  const left = numberOr(object.left, 0);
  const top = numberOr(object.top, 0);
  const width = numberOr(object.width, 0) * Math.abs(numberOr(object.scaleX, 1));
  const height = numberOr(object.height, 0) * Math.abs(numberOr(object.scaleY, 1));
  const angle = numberOr(object.angle, 0);
  const opacity = numberOr(object.opacity, 1);
  const transform = [
    `rotate(${angle}deg)`,
    object.flipX ? "scaleX(-1)" : "",
    object.flipY ? "scaleY(-1)" : "",
  ].filter(Boolean).join(" ");

  const style = {
    left: `${(left / baseWidth) * 100}%`,
    top: `${(top / baseHeight) * 100}%`,
    width: `${(width / baseWidth) * 100}%`,
    height: `${(height / baseHeight) * 100}%`,
    opacity,
    transform,
    transformOrigin: "center",
  };

  if (object.type === "image" && typeof object.src === "string") {
    return (
      <img
        alt=""
        data-testid="preview-image-object"
        className="absolute select-none object-fill ring-1 ring-black/10"
        decoding="async"
        draggable={false}
        src={object.src}
        style={style}
      />
    );
  }

  if (object.type === "rect") {
    const scaleX = Math.abs(numberOr(object.scaleX, 1));
    const scaleY = Math.abs(numberOr(object.scaleY, 1));
    const vw = Math.max(width, 0.0001);
    const vh = Math.max(height, 0.0001);
    const fill = typeof object.fill === "string" && object.fill ? object.fill : "transparent";
    const hasStroke = isVisibleColor(object.stroke) && numberOr(object.strokeWidth, 0) > 0;
    const strokeWidth = hasStroke
      ? numberOr(object.strokeWidth, 0) * ((scaleX + scaleY) / 2)
      : 0;
    const rx = Math.min(numberOr(object.rx, 0) * scaleX, vw / 2);
    const ry = Math.min(numberOr(object.ry, 0) * scaleY, vh / 2);
    const inset = strokeWidth / 2;
    const rectProps = {
      x: inset,
      y: inset,
      width: Math.max(vw - strokeWidth, 0),
      height: Math.max(vh - strokeWidth, 0),
      rx: Math.max(rx - inset, 0),
      ry: Math.max(ry - inset, 0),
    };
    return (
      <svg
        aria-hidden="true"
        data-testid="preview-rect-object"
        className="absolute select-none overflow-visible"
        preserveAspectRatio="none"
        style={style}
        viewBox={`0 0 ${vw} ${vh}`}
      >
        <rect
          {...rectProps}
          style={{
            fill,
            stroke: hasStroke ? (object.stroke as string) : "none",
            strokeWidth,
          }}
        />
        {!hasStroke && isNearWhite(fill) ? (
          <rect
            {...rectProps}
            vectorEffect="non-scaling-stroke"
            style={{ fill: "none", stroke: "rgba(0,0,0,0.12)", strokeWidth: 1 }}
          />
        ) : null}
      </svg>
    );
  }

  return (
    <div
      className="absolute flex items-center justify-center overflow-hidden rounded-[2px] border border-[#823f36] bg-[#bf533d]/20 text-[10px] font-semibold uppercase tracking-normal text-[#823f36]"
      style={{
        ...style,
        backgroundColor: typeof object.fill === "string" ? object.fill : undefined,
      }}
    >
      {object.type || "object"}
    </div>
  );
}

function StatusPanel({ loadState }: { loadState: LoadState }) {
  const status = useMemo(() => {
    if (loadState.status === "idle") {
      return {
        label: "No file",
        tone: "neutral",
        detail: "Waiting",
      };
    }
    if (loadState.status === "loading") {
      return {
        label: "Parsing",
        tone: "active",
        detail: loadState.fileName,
      };
    }
    if (loadState.status === "error") {
      return {
        label: "Error",
        tone: "danger",
        detail: loadState.message,
      };
    }
    if (loadState.preview.status === "ready") {
      return {
        label: "Ready",
        tone: "success",
        detail: `${loadState.preview.fileName} · ${bytesLabel(loadState.preview.size)}`,
      };
    }
    if (loadState.preview.status === "encrypted") {
      return {
        label: "Wrapped",
        tone: "warning",
        detail: loadState.preview.message,
      };
    }
    return {
      label: "Unsupported",
      tone: "danger",
      detail: loadState.preview.message,
    };
  }, [loadState]);

  return (
    <section className="rounded-md border border-[#d7dde3] bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <span className={`h-3 w-3 rounded-full ${toneClass(status.tone)}`} />
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-[#18212b]">
            {status.label}
          </h2>
          <p className="mt-1 break-words text-sm leading-6 text-[#53606c]">
            {status.detail}
          </p>
        </div>
      </div>
    </section>
  );
}

function ProjectPanel({ preview }: { preview: EmpfPreview }) {
  const info = preview.projectInfo;
  const project = info?.project_info;
  const canvas = info?.canvases?.[info.canvasesIndex ?? 0] ?? info?.canvases?.[0];
  const printParam = parsePrintParam(canvas?.print_param);
  const projectName = project?.project_name || canvas?.canvas_name || "Untitled";
  const objectCount = preview.canvases.reduce((sum, item) => sum + item.objects.length, 0);
  const payloadLabel = preview.wrapper.payloadLength
    ? bytesLabel(preview.wrapper.payloadLength)
    : preview.status === "ready"
      ? "ZIP archive"
      : "Unknown";

  return (
    <section className="rounded-md border border-[#d7dde3] bg-white p-4 shadow-sm">
      <h2 className="text-base font-semibold text-[#18212b]">Project</h2>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <MetaItem label="Name" value={projectName} wide />
        <MetaItem label="Source" value={preview.sourceKind} />
        <MetaItem label="Payload" value={payloadLabel} />
        <MetaItem label="Objects" value={String(objectCount)} />
        <MetaItem label="Canvas" value={canvas ? `${canvas.base_map_width ?? "?"} × ${canvas.base_map_height ?? "?"}` : "Unknown"} />
        <MetaItem label="Quality" value={printParam?.imgQuality ? `${printParam.imgQuality} dpi` : "Unknown"} />
        <MetaItem label="Created" value={timestampLabel(project?.create_time ?? canvas?.create_time)} wide />
      </dl>

      {preview.status === "encrypted" ? (
        <div className="mt-4 rounded-md border border-[#ead38a] bg-[#fff8df] p-3 text-sm leading-6 text-[#715319]">
          {preview.message}
        </div>
      ) : null}

      {preview.wrapper.fields.length ? (
        <div className="mt-4 border-t border-[#dfe5ea] pt-4">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5f6b76]">
            Wrapper fields
          </p>
          <div className="mt-3 grid gap-2">
            {preview.wrapper.fields.map((field) => (
              <div
                className="grid grid-cols-[76px_1fr] gap-2 rounded-md bg-[#eef2f5] px-3 py-2 text-xs"
                key={`${field.tag}-${field.length}-${field.hex}`}
              >
                <span className="font-semibold text-[#18212b]">{field.label}</span>
                <span className="truncate text-right text-[#53606c]">
                  {field.text ?? (field.hex || `${field.length} bytes`)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function LayerPanel({ canvas }: { canvas: EmpfCanvas | null }) {
  const objects = canvas?.objects ?? [];

  return (
    <section className="min-h-0 rounded-md border border-[#d7dde3] bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[#18212b]">Layers</h2>
        <span className="rounded-md bg-[#e6f0ea] px-2 py-1 text-xs font-semibold text-[#36523e]">
          {objects.length}
        </span>
      </div>
      <div className="mt-4 grid max-h-[360px] gap-2 overflow-auto pr-1">
        {objects.length ? objects.map((object, index) => (
          <LayerRow key={object.id ?? index} object={object} />
        )) : (
          <p className="text-sm leading-6 text-[#53606c]">No canvas objects found.</p>
        )}
      </div>
    </section>
  );
}

function LayerRow({ object }: { object: EmpfObject }) {
  const width = numberOr(object.width, 0) * Math.abs(numberOr(object.scaleX, 1));
  const height = numberOr(object.height, 0) * Math.abs(numberOr(object.scaleY, 1));
  const name = object._layerNameCus || object._layerName || object.type || "Layer";
  const mode = typeof object.subPrintModel === "number"
    ? inkModeLabels[object.subPrintModel] ?? `Mode ${object.subPrintModel}`
    : "No ink mode";

  return (
    <article className="rounded-md border border-[#dfe5ea] bg-white p-3">
      <div className="flex items-start gap-3">
        <LayerThumb object={object} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-[#18212b]">{name}</h3>
          <p className="mt-1 truncate text-xs text-[#5f6b76]">{mode}</p>
          <p className="mt-2 text-xs text-[#53606c]">
            {e1UnitsToMm(width).toFixed(1)} × {e1UnitsToMm(height).toFixed(1)} mm
          </p>
        </div>
        <div className="flex flex-col gap-1 text-right text-[11px] font-semibold uppercase tracking-normal">
          {object.visible === false ? <span className="text-[#9a4f20]">Hidden</span> : null}
          {object._skipPrint ? <span className="text-[#823f36]">Skip</span> : null}
        </div>
      </div>
    </article>
  );
}

function LayerThumb({ object }: { object: EmpfObject }) {
  if (object.type === "image" && typeof object.src === "string") {
    return (
      <span className="flex h-12 w-12 shrink-0 overflow-hidden rounded-md border border-[#d7dde3] bg-[#eef2f5]">
        <img alt="" className="h-full w-full object-contain" src={object.src} />
      </span>
    );
  }

  return (
    <span
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-[#d7dde3] bg-[#e9edf1] text-xs font-semibold uppercase text-[#5f6b76]"
      style={{ backgroundColor: typeof object.fill === "string" ? object.fill : undefined }}
    >
      {object.type === "rect" ? null : object.type?.slice(0, 4) || "obj"}
    </span>
  );
}

function ArchivePanel({ preview }: { preview: EmpfPreview }) {
  return (
    <section className="rounded-md border border-[#d7dde3] bg-white p-4 shadow-sm">
      <h2 className="text-base font-semibold text-[#18212b]">Archive</h2>
      {preview.errors.length ? (
        <div className="mt-3 rounded-md border border-[#e7b8a8] bg-[#fff3ee] p-3 text-sm leading-6 text-[#823f36]">
          {preview.errors.join(" ")}
        </div>
      ) : null}
      <div className="mt-4 grid max-h-[260px] gap-2 overflow-auto pr-1">
        {preview.archiveFiles.length ? preview.archiveFiles.map((entry) => (
          <div
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-md bg-[#eef2f5] px-3 py-2 text-xs"
            key={entry.name}
          >
            <span className="min-w-0 overflow-x-auto whitespace-nowrap pb-1 font-medium text-[#18212b] [scrollbar-width:thin]">
              {entry.name}
            </span>
            <span className="text-[#5f6b76]">{bytesLabel(entry.uncompressedSize)}</span>
          </div>
        )) : (
          <p className="text-sm leading-6 text-[#53606c]">
            No readable archive entries.
          </p>
        )}
      </div>
    </section>
  );
}

function MetaItem({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: string;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5f6b76]">
        {label}
      </dt>
      <dd className="mt-1 truncate text-sm font-medium text-[#18212b]">{value}</dd>
    </div>
  );
}

function parsePrintParam(value?: string) {
  if (!value) {
    return null;
  }
  try {
    return JSON.parse(value) as {
      color?: string;
      cavas_map?: string;
      format_size_w?: number;
      format_size_h?: number;
      imgQuality?: number;
    };
  } catch {
    return null;
  }
}

function numberOr(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function toneClass(tone: string) {
  switch (tone) {
    case "success":
      return "bg-[#0d6f63]";
    case "warning":
      return "bg-[#d9b44a]";
    case "danger":
      return "bg-[#bf533d]";
    case "active":
      return "bg-[#4e79a7]";
    default:
      return "bg-[#9aa39c]";
  }
}
