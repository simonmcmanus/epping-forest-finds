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

// The EXIF Orientation (1-8) from an APP1 segment payload, or 0 when it is absent or the EXIF is malformed.
function exifOrientation(seg) {
  try {
    if (seg.length < 14 || seg.toString("latin1", 0, 6) !== "Exif\0\0") return 0;
    const tiff = seg.subarray(6);
    const le = tiff.toString("latin1", 0, 2) === "II";
    if (!le && tiff.toString("latin1", 0, 2) !== "MM") return 0;
    const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    if (u16(2) !== 42) return 0;
    const ifd = u32(4);
    const count = u16(ifd);
    for (let i = 0; i < count; i += 1) {
      const entry = ifd + 2 + i * 12;
      if (u16(entry) === 0x0112) {
        const value = u16(entry + 8);
        return value >= 2 && value <= 8 ? value : 0;
      }
    }
  } catch { /* malformed EXIF: treated as no orientation */ }
  return 0;
}

// A minimal APP1 EXIF segment holding only the Orientation tag (big-endian, one IFD0 entry): no GPS or other tag.
function orientationSegment(orientation) {
  const seg = Buffer.alloc(36);
  seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(34, 2);
  seg.write("Exif\0\0", 4, "latin1");
  seg.write("MM", 10, "latin1"); seg.writeUInt16BE(42, 12); seg.writeUInt32BE(8, 14);
  seg.writeUInt16BE(1, 18); // one entry
  seg.writeUInt16BE(0x0112, 20); seg.writeUInt16BE(3, 22); seg.writeUInt32BE(1, 24); seg.writeUInt16BE(orientation, 28);
  return seg; // the next-IFD offset (4 bytes) is left zero
}

// Photos from a phone carry the place they were taken (EXIF GPS) and sometimes more (XMP). The app already asks
// for the tree's position separately, so the stored bytes keep the picture and drop that metadata. Bytes that
// are not a well-formed image of the claimed type are returned unchanged (a viewer cannot read metadata from them).
function stripJpegMetadata(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts = [bytes.subarray(0, 2)];
  let pos = 2;
  let orientation = 0;
  let orientationAt = 1; // index in `parts` after which the orientation segment goes
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) return bytes;
    const marker = bytes[pos + 1];
    if (marker === 0xff) { pos += 1; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) { parts.push(bytes.subarray(pos)); if (orientation) parts.splice(orientationAt, 0, orientationSegment(orientation)); return Buffer.concat(parts); } // scan data follows
    const length = bytes.readUInt16BE(pos + 2);
    if (length < 2 || pos + 2 + length > bytes.length) return bytes;
    // APP1 holds EXIF and XMP, APP13 the IPTC block.
    // The one thing kept is the Orientation, rewritten as a minimal segment, so a rotated photo stays upright.
    if (marker === 0xe1 && !orientation) orientation = exifOrientation(bytes.subarray(pos + 4, pos + 2 + length));
    if (marker !== 0xe1 && marker !== 0xed) {
      parts.push(bytes.subarray(pos, pos + 2 + length));
      if (marker === 0xe0 && bytes.toString("latin1", pos + 4, pos + 9) === "JFIF\0") orientationAt = parts.length; // right after JFIF, wherever it sits
    }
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
  configureBlobContext, parsePhoto, stripPhotoMetadata, stripJpegMetadata, savePhoto, deletePhoto, photoIdFor, setPhotoStore, photoStoreFor, photoStoreName,
};
