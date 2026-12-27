import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Collection, ImageRef } from "./types";
import { getCanonicalBlob } from "./archiveStorage";
import { validateCanonicalBlob } from "./imageProcessing";
import { ErrorCode, fail as throwCoded } from "./i18n/errorCodes";
import { normalizeCustomPlatforms } from "./platformStorage";

const FORMAT = "promptary-backup";
const FORMAT_VERSION = 1;
export const MAX_ZIP_BYTES = 100 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRY_COUNT = 10_001;
const MAX_MANIFEST_BYTES = 5 * 1024 * 1024;
const MAX_CANONICAL_BYTES = 20 * 1024 * 1024;

interface Manifest {
  format: typeof FORMAT;
  version: typeof FORMAT_VERSION;
  exportedAt: string;
  collections: Collection[];
  settings: {
    customPlatforms: string[];
  };
}

type BackupCollection = Omit<Collection, "createdAt" | "updatedAt"> & {
  createdAt?: string;
  addedAt?: string;
  updatedAt?: string;
};

export interface BackupBundle {
  collections: Collection[];
  images: Map<string, Blob>;
  customPlatforms?: string[];
}

function allImageRefs(collections: Collection[]) {
  const refs = new Map<string, ImageRef>();
  for (const collection of collections) {
    for (const image of collection.referenceImages) refs.set(image.id, image);
    for (const attempt of collection.attempts) for (const image of attempt.images) refs.set(image.id, image);
  }
  return refs;
}

function fail(code: ErrorCode = ErrorCode.backupInvalid): never {
  throwCoded(code);
}

function imagePath(image: ImageRef): string {
  const extension = image.mimeType === "image/webp" ? "webp" : image.mimeType === "image/jpeg" ? "jpg" : "png";
  return `images/${image.id}.${extension}`;
}

function validImageRef(value: unknown): value is ImageRef {
  const image = value as Partial<ImageRef> | null;
  return Boolean(image && typeof image.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(image.id) &&
    Number.isInteger(image.width) && image.width! > 0 && Number.isInteger(image.height) && image.height! > 0 &&
    ["image/webp", "image/jpeg", "image/png"].includes(image.mimeType ?? "") && Number.isInteger(image.byteSize) && image.byteSize! > 0 &&
    typeof image.createdAt === "string" && Number.isFinite(Date.parse(image.createdAt)));
}

function validClassification(value: unknown) {
  if (value === undefined) return true;
  const classification = value as { sourcePrompt?: unknown; overrides?: unknown };
  return Boolean(classification && typeof classification.sourcePrompt === "string" && classification.overrides &&
    typeof classification.overrides === "object" && !Array.isArray(classification.overrides) &&
    Object.values(classification.overrides).every((category) => ["appearance", "clothing", "pose", "background", "composition", "lighting", "style", "other"].includes(category as string)));
}

function validateCollections(value: unknown): asserts value is BackupCollection[] {
  if (!Array.isArray(value)) fail();
  const collectionIds = new Set<string>();
  const imageRefs = new Map<string, string>();
  for (const raw of value) {
    const collection = raw as BackupCollection;
    if (!collection) fail();
    const createdAt = collection.createdAt ?? collection.addedAt;
    const updatedAt = collection.updatedAt ?? createdAt;
    if (typeof collection.id !== "string" || !collection.id || collectionIds.has(collection.id) ||
      typeof collection.originalPrompt !== "string" || typeof collection.collectionNotes !== "string" ||
      typeof collection.isFavorite !== "boolean" || typeof collection.promptPending !== "boolean" ||
      !["tried", "want", "ref"].includes(collection.status) || !Number.isFinite(Date.parse(createdAt ?? "")) ||
      !Number.isFinite(Date.parse(updatedAt ?? "")) || (collection.name !== undefined && typeof collection.name !== "string") ||
      (collection.source !== undefined && typeof collection.source !== "string") || !validClassification(collection.promptClassification) ||
      !Array.isArray(collection.tags) || !collection.tags.every((tag) => typeof tag === "string") ||
      !Array.isArray(collection.referenceImages) || !collection.referenceImages.every(validImageRef) || !Array.isArray(collection.attempts)) fail();
    collectionIds.add(collection.id);
    const attemptIds = new Set<string>();
    for (const attempt of collection.attempts) {
      if (!attempt || typeof attempt.id !== "string" || !attempt.id || attemptIds.has(attempt.id) ||
        typeof attempt.platform !== "string" || typeof attempt.prompt !== "string" || typeof attempt.notes !== "string" ||
        (attempt.promptMode !== undefined && attempt.promptMode !== "original" && attempt.promptMode !== "custom") ||
        !Number.isFinite(Date.parse(attempt.date)) || !Number.isFinite(Date.parse(attempt.createdAt)) ||
        !Array.isArray(attempt.images) || !attempt.images.every(validImageRef) || !validClassification(attempt.promptClassification) ||
        (attempt.name !== undefined && typeof attempt.name !== "string") || (attempt.model !== undefined && typeof attempt.model !== "string") ||
        !(attempt.rating === null || [1, 2, 3, 4, 5].includes(attempt.rating))) fail();
      attemptIds.add(attempt.id);
    }
    const cover = collection.coverSource;
    const collectionImages = [...collection.referenceImages, ...collection.attempts.flatMap((attempt) => attempt.images)];
    if (!cover || (collectionImages.length > 0 && !collectionImages.some((image) => image.id === cover.imageId)) ||
      (collectionImages.length === 0 && (cover.type !== "reference" || cover.imageId !== ""))) fail();
    if (cover.type === "attempt" && !collection.attempts.some((attempt) => attempt.id === cover.attemptId && attempt.images.some((image) => image.id === cover.imageId))) fail();
    if (cover.type !== "reference" && cover.type !== "attempt") fail();
    for (const image of collectionImages) {
      const signature = `${image.width}:${image.height}:${image.byteSize}:${image.mimeType}:${image.createdAt}`;
      const previous = imageRefs.get(image.id);
      if (previous !== undefined && previous !== signature) fail(ErrorCode.backupDuplicateMeta);
      imageRefs.set(image.id, signature);
    }
  }
}

function inspectZip(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_ZIP_BYTES) fail(ErrorCode.backupZipTooLarge);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= Math.max(0, bytes.byteLength - 65_557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) fail();
  const entries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0 ||
    view.getUint16(eocd + 8, true) !== entries ||
    (eocd >= 20 && view.getUint32(eocd - 20, true) === 0x07064b50)) fail(ErrorCode.backupZipUnsupported);
  if (entries > MAX_ENTRY_COUNT || centralOffset + centralSize > bytes.byteLength) fail(ErrorCode.backupZipTooMany);
  const centralEnd = centralOffset + centralSize;
  if (centralEnd > eocd) fail();
  const checkedEntries = new Map<string, { size: number; originalSize: number; compression: number }>();
  let cursor = centralOffset;
  let total = 0;
  const names = new Set<string>();
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > centralEnd || view.getUint32(cursor, true) !== 0x02014b50) fail();
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const size = view.getUint32(cursor + 24, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    if (cursor + 46 + nameLength + extraLength + commentLength > centralEnd) fail();
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) fail(ErrorCode.backupZipUnsupported);
    if (method === 0 && compressedSize !== size) fail();
    const name = strFromU8(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (!name || name.includes("\\") || name.startsWith("/") || name.split("/").includes("..") || names.has(name)) fail(ErrorCode.backupZipUnsafePath);
    names.add(name);
    checkedEntries.set(name, { size: compressedSize, originalSize: size, compression: method });
    if ((name === "manifest.json" && size > MAX_MANIFEST_BYTES) || (name.startsWith("images/") && size > MAX_CANONICAL_BYTES)) {
      fail(ErrorCode.backupZipEntryTooLarge);
    }
    total += size;
    if (total > MAX_UNCOMPRESSED_BYTES) fail(ErrorCode.backupZipUncompressed);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== centralEnd) fail();
  return checkedEntries;
}

export async function createBackup(collections: Collection[], customPlatforms: string[]): Promise<Blob> {
  const refs = allImageRefs(collections);
  const files: Record<string, Uint8Array> = {};
  const manifest: Manifest = {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    collections,
    settings: { customPlatforms: normalizeCustomPlatforms(customPlatforms) },
  };
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  for (const [id, ref] of refs) {
    const blob = await getCanonicalBlob(id);
    await validateCanonicalBlob(blob, ref);
    files[imagePath(ref)] = new Uint8Array(await blob.arrayBuffer());
  }
  return new Blob([zipSync(files, { level: 0 })], { type: "application/zip" });
}

/** 上傳前確認這份備份符合匯入限制，避免存了一份無法還原的檔案。 */
export async function assertRestorable(zip: Blob) {
  if (zip.size > MAX_ZIP_BYTES) fail(ErrorCode.cloudTooLarge);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  try { inspectZip(bytes); } catch { fail(ErrorCode.cloudTooLarge); }
}

export async function parseBackup(file: File): Promise<BackupBundle> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checkedEntries = inspectZip(bytes);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter(entry) {
      // Enforce the preflight result before fflate allocates each output buffer.
      const checked = checkedEntries.get(entry.name);
      if (!checked || checked.size !== entry.size || checked.originalSize !== entry.originalSize ||
        checked.compression !== entry.compression) fail();
      checkedEntries.delete(entry.name);
      return true;
    } });
    if (checkedEntries.size !== 0) fail();
  } catch { fail(); }
  const manifestBytes = files["manifest.json"];
  if (!manifestBytes || manifestBytes.byteLength > MAX_MANIFEST_BYTES) fail();
  let manifest: unknown;
  try { manifest = JSON.parse(strFromU8(manifestBytes).replace(/^\uFEFF/, "")); } catch { fail(); }
  const candidate = manifest as Partial<Omit<Manifest, "collections" | "settings">> & { collections?: unknown; settings?: unknown };
  if (candidate.format !== FORMAT || candidate.version !== FORMAT_VERSION || !Number.isFinite(Date.parse(candidate.exportedAt ?? ""))) fail();
  validateCollections(candidate.collections);
  const collections = candidate.collections.map((collection) => ({
    ...Object.fromEntries(Object.entries(collection).filter(([key]) => key !== "addedAt")),
    createdAt: collection.createdAt ?? collection.addedAt!,
    updatedAt: collection.updatedAt ?? collection.createdAt ?? collection.addedAt!,
    attempts: collection.attempts.map((attempt) => ({
      ...attempt,
      promptMode: attempt.promptMode ?? (attempt.prompt.trim() === collection.originalPrompt.trim() ? "original" : "custom"),
    })),
  })) as Collection[];
  let customPlatforms: string[] | undefined;
  if (candidate.settings !== undefined) {
    if (!candidate.settings || typeof candidate.settings !== "object" || Array.isArray(candidate.settings)) fail();
    const value = (candidate.settings as { customPlatforms?: unknown }).customPlatforms;
    if (value !== undefined) {
      if (!Array.isArray(value) || !value.every((platform) => typeof platform === "string")) fail();
      customPlatforms = normalizeCustomPlatforms(value);
    }
  }
  const refs = allImageRefs(collections);
  const expectedPaths = new Set(["manifest.json", ...[...refs.values()].map(imagePath)]);
  if (Object.keys(files).some((name) => !expectedPaths.has(name)) || Object.keys(files).length !== expectedPaths.size) fail();
  const images = new Map<string, Blob>();
  for (const [id, ref] of refs) {
    const imageBytes = files[imagePath(ref)];
    if (!imageBytes || imageBytes.byteLength > MAX_CANONICAL_BYTES) fail(ErrorCode.backupImageMissing);
    const blob = new Blob([imageBytes.slice().buffer], { type: ref.mimeType });
    await validateCanonicalBlob(blob, ref);
    images.set(id, blob);
  }
  return { collections, images, customPlatforms };
}

export function mergeBackup(current: Collection[], incoming: Collection[]) {
  const currentById = new Map(current.map((collection) => [collection.id, collection]));
  const seenIncoming = new Set<string>();
  const addedCollections: Collection[] = [];
  const updatedCollections = new Map<string, Collection>();
  let kept = 0;
  for (const collection of incoming) {
    if (seenIncoming.has(collection.id)) { kept++; continue; }
    seenIncoming.add(collection.id);
    const local = currentById.get(collection.id);
    if (!local) { addedCollections.push(collection); continue; }
    if (collectionTime(collection) > collectionTime(local)) updatedCollections.set(collection.id, collection);
    else kept++;
  }
  const selectedCollections = [...addedCollections, ...updatedCollections.values()];
  const requiredImageRefs = allImageRefs(selectedCollections);
  const requiredImageIds = new Set(requiredImageRefs.keys());
  return {
    collections: [...addedCollections, ...current.map((collection) => updatedCollections.get(collection.id) ?? collection)],
    added: addedCollections.length,
    updated: updatedCollections.size,
    kept,
    requiredImageIds,
    requiredImageRefs,
    updatedCollectionIds: new Set(updatedCollections.keys()),
  };
}

function collectionTime(collection: Collection): number {
  const legacy = collection as Collection & { addedAt?: string };
  return Date.parse(collection.updatedAt || collection.createdAt || legacy.addedAt || "");
}
