import type { Response } from "express";
import { DOCUMENT_TYPES, type DocumentContentType } from "@gizmocare/shared";

/**
 * What a file really is, from its first bytes (never trust the name or the browser's label).
 * Returns null for anything we don't accept.
 */
export function sniffType(buf: Buffer): DocumentContentType | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (buf.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

export const isDocumentType = (t: string): t is DocumentContentType => (DOCUMENT_TYPES as readonly string[]).includes(t);

/**
 * Removes metadata (EXIF: GPS location, phone model, time) from a JPEG by dropping its APP1–APP15 and comment segments.
 * The picture itself is untouched. The apps also shrink photos before upload, which removes it too; this is the safety net.
 */
export function stripJpegMetadata(buf: Buffer): Buffer {
  const out: Buffer[] = [buf.subarray(0, 2)]; // SOI
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return buf; // not what we expected: keep the original rather than break it
    const marker = buf[i + 1]!;
    if (marker === 0xda) {
      out.push(buf.subarray(i)); // start of scan: the rest is picture data
      return Buffer.concat(out);
    }
    const len = buf.readUInt16BE(i + 2);
    const segment = buf.subarray(i, i + 2 + len);
    const isMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe; // APP1..APP15, COM (APP0/JFIF is kept)
    if (!isMeta) out.push(segment);
    i += 2 + len;
  }
  return buf;
}

/** PNG: drops text chunks and the eXIf chunk (where location and notes can hide). */
export function stripPngMetadata(buf: Buffer): Buffer {
  const out: Buffer[] = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    const chunk = buf.subarray(i, i + 12 + len);
    if (!["tEXt", "zTXt", "iTXt", "eXIf", "tIME"].includes(type)) out.push(chunk);
    i += 12 + len;
    if (type === "IEND") break;
  }
  return Buffer.concat(out);
}

export function stripMetadata(buf: Buffer, type: DocumentContentType): Buffer {
  if (type === "image/jpeg") return stripJpegMetadata(buf);
  if (type === "image/png") return stripPngMetadata(buf);
  return buf; // WebP/PDF: the apps re-encode photos; PDFs are kept as uploaded
}

/** Sends a private file: never cached by shared caches, never sniffed as another type. */
export function sendPrivateFile(res: Response, data: Buffer, contentType: string) {
  res.set({
    "content-type": contentType,
    "content-length": String(data.length),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-disposition": "inline",
    "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  });
  res.end(data);
}

