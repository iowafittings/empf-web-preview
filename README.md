# EMPF Web Preview

Browser previewer for eufyMake `.empf` project files.

[Live preview](https://davidobot.net/empf-web-preview/) once the Pages build is
published.

For branch-based publishing, serve `docs/`, not the repository root. Run
`npm run build:pages` before committing so the hosted page uses compiled
JavaScript instead of Vite's source entry point.

Drop an EMPF file on the page and it will unpack the project archive, read the
canvas metadata, and draw a rough preview of the printable area. Current
eufyMake Studio exports use an `eufyMake` wrapper around an AES-GCM encrypted
ZIP payload; this viewer decrypts that wrapper in the browser.

Files stay local. There is no upload step and no server-side parser.

## Status

This is a viewer, not a replacement for eufyMake Studio. It is useful for quick
inspection, checking archive contents, and seeing layer placement. It does not
try to reproduce every Studio rendering detail.

Supported so far:

- older plain ZIP-style EMPF files
- current Studio wrapped EMPF files observed in 2026
- project metadata, canvas JSON, basic image layers, and fallback object boxes
- pan and zoom in the preview

## Run Locally

```bash
npm install
npm run dev
```

Then open the local URL printed by Vite.

For a production build:

```bash
npm run build
npm run preview
```

## Embedding

Open the viewer with `?embed=1` to get a compact layout without the header, and
`?src=<same-origin url>` to load a project automatically. In embed mode the
document never scrolls internally; it reports its content height to the parent
page, so the iframe can be sized to fit.

Messages are posted to the parent with `window.parent.postMessage(msg,
location.origin)` (the parent must be same-origin) and only when framed:

| `type` | Fields | Sent |
|---|---|---|
| `empf-preview:resize` | `height` (integer CSS px, `ceil` of content `scrollHeight`) | on load and whenever the content size changes (coalesced per animation frame) |
| `empf-preview:loaded` | `fileName`, `objects` (object count across all canvases) | once a project renders |
| `empf-preview:error` | `message` | when loading or parsing fails |

In embed mode a plain mouse wheel over the canvas scrolls the parent page; zoom
with Ctrl/Cmd + wheel (trackpad pinch works too), the toolbar buttons, or reset
with a double click. Dragging pans.

```html
<iframe id="preview" src="index.html?embed=1&src=project.empf" scrolling="no"
        style="width:100%;border:0;height:600px"></iframe>
<script>
  window.addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.source !== preview.contentWindow) return;
    if (e.data?.type === "empf-preview:resize") preview.style.height = e.data.height + "px";
  });
</script>
```

## Format Notes

The plain EMPF archive shape is easier to understand with
[TapuCosmo/empf-generator](https://github.com/TapuCosmo/empf-generator), a
JavaScript module for generating `.empf` files compatible with eufyMake Studio.

Recent Studio exports add an `eufyMake` header before the archive. In the sample
used while building this viewer, the bytes after that header are:

- 12-byte AES-GCM nonce
- encrypted ZIP bytes
- 16-byte authentication tag

The decrypted payload is then parsed as a normal ZIP-style EMPF archive.

## Caveats

This project was made for research and educational purposes. Use it at your own
risk; I take no responsibility for how it is used or for any files, devices, or
workflows affected by that use.

Zooming redraws the preview at larger layout sizes, but it cannot add detail
beyond the raster images stored in the EMPF file.

This project is based on local sample files and reverse engineering of the
installed macOS eufyMake Studio app. eufy may change the format again. If a file
does not open, keep the original around and test it in Studio before assuming it
is corrupt.
