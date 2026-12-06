"use client";

export type EmpfWrapperField = {
  tag: number;
  label: string;
  length: number;
  text: string | null;
  hex: string;
};

export type EmpfArchiveFile = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  readBytes: () => Promise<Uint8Array>;
  readText: () => Promise<string>;
};

export type EmpfObject = {
  type?: string;
  id?: string;
  src?: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  scaleX?: number;
  scaleY?: number;
  angle?: number;
  opacity?: number;
  visible?: boolean;
  flipX?: boolean;
  flipY?: boolean;
  fill?: string;
  stroke?: string | null;
  strokeWidth?: number;
  rx?: number;
  ry?: number;
  subPrintModel?: number;
  whiteLayerNum?: number;
  colorLayerNum?: number;
  varnishLayerNum?: number;
  _layerName?: string;
  _layerNameCus?: string;
  _skipPrint?: boolean;
  [key: string]: unknown;
};

export type EmpfCanvas = {
  fileName: string;
  version?: string;
  id?: string;
  objects: EmpfObject[];
};

export type EmpfProjectInfo = {
  project_info?: {
    project_name?: string;
    project_id?: string;
    category?: number;
    sub_category?: number;
    create_time?: number;
    update_time?: number;
    sort_order?: string[];
  };
  canvases?: Array<{
    canvas_id?: string;
    canvas_name?: string;
    base_map?: string;
    base_map_width?: number;
    base_map_height?: number;
    print_param?: string;
    create_time?: number;
    update_time?: number;
  }>;
  canvasesIndex?: number;
};

export type EmpfPreview = {
  status: "ready" | "encrypted" | "unsupported";
  fileName: string;
  size: number;
  sourceKind: "zip" | "eufyMake-wrapper" | "unknown";
  message: string;
  wrapper: {
    headerLength: number | null;
    payloadLength: number | null;
    fields: EmpfWrapperField[];
  };
  archiveFiles: Array<{
    name: string;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
  }>;
  projectInfo: EmpfProjectInfo | null;
  canvases: EmpfCanvas[];
  errors: string[];
};

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();
const E1_UNITS_PER_MM = 1.9685;
const STUDIO_AES_GCM_NONCE_LENGTH = 12;
const STUDIO_AES_GCM_TAG_LENGTH = 16;
// Studio double-base64 decodes its bundled key to this 32-byte AES-256-GCM key.
const EUFYMAKE_STUDIO_CONTENT_KEY = "ab24ba760a896cd89eb9e15a9caec7fa";

export const inkModeLabels: Record<number, string> = {
  0: "White + CMYK",
  1: "CMYK",
  2: "Gloss",
  3: "White",
  4: "CMYK + White",
  5: "CMYK + White + CMYK",
  6: "CMYK + Gloss",
  7: "White + CMYK + Gloss",
  111: "Sticker",
};

export function e1UnitsToMm(value: number) {
  return value / E1_UNITS_PER_MM;
}

export function bytesLabel(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function timestampLabel(value?: number) {
  if (!value) {
    return "Unknown";
  }
  return new Date(value * 1000).toLocaleString();
}

export async function parseEmpfFile(file: File): Promise<EmpfPreview> {
  const data = new Uint8Array(await file.arrayBuffer());
  const wrapper = readEufyWrapper(data);
  let payload = wrapper
    ? data.slice(wrapper.headerLength)
    : data;
  let decryptedWrapper = false;
  let decryptionError: string | null = null;

  if (wrapper && !isZip(payload)) {
    try {
      const decryptedPayload = await decryptEufyStudioPayload(data, wrapper.headerLength);
      if (isZip(decryptedPayload)) {
        payload = decryptedPayload;
        decryptedWrapper = true;
      } else {
        decryptionError = "decrypted bytes were not a ZIP archive";
      }
    } catch (error) {
      decryptionError = errorMessage(error);
    }
  }

  const base: Omit<EmpfPreview, "status" | "message"> = {
    fileName: file.name,
    size: file.size,
    sourceKind: wrapper ? "eufyMake-wrapper" : isZip(payload) ? "zip" : "unknown",
    wrapper: {
      headerLength: wrapper?.headerLength ?? null,
      payloadLength: wrapper ? payload.byteLength : null,
      fields: wrapper?.fields ?? [],
    },
    archiveFiles: [],
    projectInfo: null,
    canvases: [],
    errors: [],
  };

  if (!isZip(payload)) {
    const message = wrapper
      ? `Current Studio-style eufyMake envelope detected, but AES-GCM decryption did not produce a readable project${decryptionError ? `: ${decryptionError}` : "."}`
      : "This file is not a ZIP-style EMPF and does not expose a readable eufyMake project archive.";
    return {
      ...base,
      status: wrapper ? "encrypted" : "unsupported",
      message,
    };
  }

  const archive = await readZip(payload);
  const archiveFiles = archive.files.map((entry) => ({
    name: entry.name,
    method: entry.method,
    compressedSize: entry.compressedSize,
    uncompressedSize: entry.uncompressedSize,
  }));

  const errors: string[] = [];
  let projectInfo: EmpfProjectInfo | null = null;
  const projectFile = archive.find("Metadata/project_info.json");
  if (projectFile) {
    try {
      projectInfo = JSON.parse(await projectFile.readText());
    } catch (error) {
      errors.push(`Could not parse Metadata/project_info.json: ${errorMessage(error)}`);
    }
  } else {
    errors.push("Missing Metadata/project_info.json.");
  }

  const canvases: EmpfCanvas[] = [];
  const canvasFiles = archive.files.filter((entry) =>
    /^Asset\/project_file\/canvas_.*\.json$/i.test(entry.name),
  );
  for (const entry of canvasFiles) {
    try {
      const parsed = JSON.parse(await entry.readText()) as EmpfCanvas;
      canvases.push({
        fileName: entry.name,
        version: parsed.version,
        id: parsed.id,
        objects: Array.isArray(parsed.objects) ? parsed.objects : [],
      });
    } catch (error) {
      errors.push(`Could not parse ${entry.name}: ${errorMessage(error)}`);
    }
  }

  return {
    ...base,
    status: "ready",
    message: decryptedWrapper
      ? "Decrypted Studio AES-GCM envelope and opened ZIP project archive."
      : "Readable ZIP-style EMPF archive.",
    archiveFiles,
    projectInfo,
    canvases,
    errors,
  };
}

async function decryptEufyStudioPayload(data: Uint8Array, headerLength: number) {
  if (data.byteLength < headerLength + STUDIO_AES_GCM_NONCE_LENGTH + STUDIO_AES_GCM_TAG_LENGTH) {
    throw new Error("encrypted payload is too small");
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto AES-GCM is unavailable in this runtime");
  }

  const nonce = data.slice(headerLength, headerLength + STUDIO_AES_GCM_NONCE_LENGTH);
  const encryptedBytes = data.slice(headerLength + STUDIO_AES_GCM_NONCE_LENGTH);
  const key = await subtle.importKey(
    "raw",
    bytesToArrayBuffer(textEncoder.encode(EUFYMAKE_STUDIO_CONTENT_KEY)),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const decrypted = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytesToArrayBuffer(nonce),
      tagLength: STUDIO_AES_GCM_TAG_LENGTH * 8,
    },
    key,
    bytesToArrayBuffer(encryptedBytes),
  );
  return new Uint8Array(decrypted);
}

function bytesToArrayBuffer(bytes: Uint8Array) {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function readEufyWrapper(data: Uint8Array) {
  if (data.byteLength < 12 || textDecoder.decode(data.slice(0, 8)) !== "eufyMake") {
    return null;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const headerLength = view.getUint32(8, false);
  const fields: EmpfWrapperField[] = [];
  let offset = 12;

  while (offset + 3 <= headerLength && offset + 3 <= data.byteLength) {
    const tag = data[offset];
    const length = view.getUint16(offset + 1, false);
    const valueStart = offset + 3;
    const valueEnd = Math.min(valueStart + length, data.byteLength, headerLength);
    const value = data.slice(valueStart, valueEnd);
    fields.push({
      tag,
      label: wrapperFieldLabel(tag),
      length,
      text: printableText(value),
      hex: Array.from(value.slice(0, 16))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join(" "),
    });
    offset = valueStart + length;
  }

  return {
    headerLength: Math.min(headerLength, data.byteLength),
    fields,
  };
}

function wrapperFieldLabel(tag: number) {
  switch (tag) {
    case 1:
      return "Format";
    case 3:
      return "Protection";
    case 4:
      return "Mode";
    case 5:
      return "Kind";
    case 6:
      return "Payload";
    default:
      return `Field ${tag}`;
  }
}

function printableText(value: Uint8Array) {
  const trimmed = textDecoder.decode(value).replace(/\0+$/g, "").trim();
  if (!trimmed || /[\u0000-\u0008\u000e-\u001f]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function isZip(data: Uint8Array) {
  return (
    data.byteLength >= 4 &&
    data[0] === 0x50 &&
    data[1] === 0x4b &&
    (data[2] === 0x03 || data[2] === 0x05 || data[2] === 0x07) &&
    (data[3] === 0x04 || data[3] === 0x06 || data[3] === 0x08)
  );
}

async function readZip(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const eocdOffset = findEndOfCentralDirectory(view);
  if (eocdOffset === -1) {
    throw new Error("Could not find ZIP central directory.");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirectoryOffset = view.getUint32(eocdOffset + 16, true);
  const files: EmpfArchiveFile[] = [];
  let cursor = centralDirectoryOffset;

  for (let index = 0; index < totalEntries; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("Invalid ZIP central directory entry.");
    }

    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nameBytes = data.slice(cursor + 46, cursor + 46 + fileNameLength);
    const name = textDecoder.decode(nameBytes);

    if (!name.endsWith("/")) {
      files.push({
        name,
        method,
        compressedSize,
        uncompressedSize,
        readBytes: () =>
          readZipEntryBytes(data, view, {
            method,
            compressedSize,
            localHeaderOffset,
          }),
        readText: async () => textDecoder.decode(await readZipEntryBytes(data, view, {
          method,
          compressedSize,
          localHeaderOffset,
        })),
      });
    }

    cursor += 46 + fileNameLength + extraLength + commentLength;
  }

  return {
    files,
    find: (name: string) => files.find((entry) => entry.name === name),
  };
}

function findEndOfCentralDirectory(view: DataView) {
  const maxCommentLength = 0xffff;
  const minOffset = Math.max(0, view.byteLength - maxCommentLength - 22);
  for (let offset = view.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      return offset;
    }
  }
  return -1;
}

async function readZipEntryBytes(
  data: Uint8Array,
  view: DataView,
  entry: {
    method: number;
    compressedSize: number;
    localHeaderOffset: number;
  },
) {
  const offset = entry.localHeaderOffset;
  if (view.getUint32(offset, true) !== 0x04034b50) {
    throw new Error("Invalid ZIP local file header.");
  }

  const fileNameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const dataOffset = offset + 30 + fileNameLength + extraLength;
  const compressed = data.slice(dataOffset, dataOffset + entry.compressedSize);

  if (entry.method === 0) {
    return compressed;
  }
  if (entry.method === 8) {
    return inflateRaw(compressed);
  }
  throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
}

async function inflateRaw(data: Uint8Array) {
  if (!("DecompressionStream" in globalThis)) {
    throw new Error("This browser does not expose DecompressionStream.");
  }
  const stream = new Blob([bytesToArrayBuffer(data)]).stream().pipeThrough(
    new DecompressionStream("deflate-raw"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
