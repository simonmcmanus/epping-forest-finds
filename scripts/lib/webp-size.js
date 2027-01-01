"use strict";
// The width and height in a WebP file's header, for all three of its forms.
module.exports = function webpSize(bytes) {
  const form = bytes.toString("ascii", 12, 16);
  if (bytes.toString("ascii", 8, 12) !== "WEBP") throw new Error("not a WebP file");
  if (form === "VP8X") return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  if (form === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
};
