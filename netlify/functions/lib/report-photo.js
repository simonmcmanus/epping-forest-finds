// Photos sent with a report: validated once and kept in the Netlify Blobs store `report-photos`.
// Shared by the public issue filer (report-missing-data) and the tree report endpoint (community-report),
// so both accept and store the same formats and sizes.
const { randomUUID } = require("crypto");
const { connectLambda, getStore } = require("@netlify/blobs");
const { isProductionDeploy } = require("./deploy-context");
const { branchName } = require("./community-store");

const REPORT_PHOTO_MAX_BYTES = 3 * 1024 * 1024;
const REPORT_PHOTO_STORE = "report-photos";

function photoStoreName(env = process.env) {
  if (isProductionDeploy(env)) return REPORT_PHOTO_STORE;
  return `${REPORT_PHOTO_STORE}-${branchName(env)}`;
}

function configureBlobContext(event) {
  if (!event?.blobs) return false;
  try {
    const headers = Object.fromEntries(
      Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value])
    );
    connectLambda({ ...event, headers });
    return true;
  } catch {
    return false;
  }
}

// Photos from a phone carry the place they were taken (EXIF GPS) and sometimes more (XMP). The app already asks
// for the tree's position separately, so the stored bytes keep the picture and drop that metadata. Bytes that
// are not a well-formed image of the claimed type are returned unchanged (a viewer cannot read metadata from them).
function stripJpegMetadata(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts = [bytes.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) return bytes;
    const marker = bytes[pos + 1];
    if (marker === 0xff) { pos += 1; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) { parts.push(bytes.subarray(pos)); return Buffer.concat(parts); } // scan data follows
    const length = bytes.readUInt16BE(pos + 2);
    if (length < 2 || pos + 2 + length > bytes.length) return bytes;
    // APP1 holds EXIF and XMP, APP13 the IPTC block.
    if (marker !== 0xe1 && marker !== 0xed) parts.push(bytes.subarray(pos, pos + 2 + length));
    pos += 2 + length;
  }
  return bytes;
}

function stripWebpMetadata(bytes) {
  if (bytes.length < 12 || bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP") return bytes;
  const chunks = [];
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const tag = bytes.toString("latin1", pos, pos + 4);
    const size = bytes.readUInt32LE(pos + 4);
    const end = pos + 8 + size + (size % 2);
    if (end > bytes.length + (size % 2)) return bytes;
    let chunk = Buffer.from(bytes.subarray(pos, Math.min(end, bytes.length)));
    if (tag === "EXIF" || tag === "XMP ") { pos = end; continue; }
    if (tag === "VP8X" && chunk.length > 8) chunk[8] &= ~0x0c; // the EXIF and XMP flags
    chunks.push(chunk);
    pos = end;
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "latin1");
  return Buffer.concat([header, body]);
}

function stripPhotoMetadata(contentType, bytes) {
  if (contentType === "image/jpeg") return stripJpegMetadata(bytes);
  if (contentType === "image/webp") return stripWebpMetadata(bytes);
  return bytes;
}

function parsePhoto(photo) {
  if (photo == null) return null;
  if (!photo || typeof photo !== "object") throw new Error("Photo must be an image file");
  const contentType = String(photo.contentType || "").toLowerCase();
  const extensions = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  if (!extensions[contentType]) throw new Error("Please use a JPEG, PNG, or WebP photo");
  const match = /^data:([^;,]+);base64,([a-z0-9+/=]+)$/i.exec(String(photo.dataUrl || ""));
  if (!match || match[1].toLowerCase() !== contentType) throw new Error("Photo data is invalid");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > REPORT_PHOTO_MAX_BYTES) throw new Error("Photo is too large");
  return { contentType, extension: extensions[contentType], bytes: stripPhotoMetadata(contentType, bytes) };
}

// Namespaces. A photo attached to a public GitHub issue lives under "photos" and is served by the public photo
// address. A tag photo a tree report keeps lives under "tree-photos", which that address never reads: it is
// private to the review (spec/spec-community.md "Photo of the tag").
const PUBLIC_PHOTOS = "photos";
const PRIVATE_TREE_PHOTOS = "tree-photos";

// Tests hand in a store of their own so nothing touches Blobs.
let storeOverride = null;
function setPhotoStore(store) { storeOverride = store; }

function photoStore(event) {
  if (storeOverride) return storeOverride;
  return configureBlobContext(event) ? getStore(photoStoreName()) : null;
}

function photoStoreFor(event) {
  return photoStore(event);
}

// A new id in a namespace, e.g. "tree-photos/<uuid>.jpg". The id is the storage key, so a reader can tell where a
// photo lives from the id alone.
function photoIdFor(namespace, extension) {
  return `${namespace}/${randomUUID()}.${extension}`;
}

// Stores a parsed photo and returns its id. Throws when storage is unavailable, so the caller can refuse
// the report (the outbox retries a 5xx) rather than file it without the photo.
async function savePhoto(event, photo, { namespace = PUBLIC_PHOTOS } = {}) {
  const store = photoStore(event);
  if (!store) throw new Error("Photo storage is unavailable");
  const photoId = photoIdFor(namespace, photo.extension);
  await store.set(photoId, photo.bytes, { metadata: { contentType: photo.contentType } });
  return photoId;
}

// Removes a stored photo. An id with no namespace is an older public photo ("photos/<id>").
async function deletePhoto(event, photoId) {
  const store = photoStore(event);
  if (!store) throw new Error("Photo storage is unavailable");
  await store.delete(photoId.includes("/") ? photoId : `${PUBLIC_PHOTOS}/${photoId}`);
}

module.exports = {
  REPORT_PHOTO_MAX_BYTES, REPORT_PHOTO_STORE, PUBLIC_PHOTOS, PRIVATE_TREE_PHOTOS,
  configureBlobContext, parsePhoto, stripPhotoMetadata, savePhoto, deletePhoto, photoIdFor, setPhotoStore, photoStoreFor, photoStoreName,
};
