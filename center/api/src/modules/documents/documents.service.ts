import { and, eq } from "drizzle-orm";
import { DOCUMENT_KIND_LABELS, DOCUMENT_MAX_BYTES, DOCUMENT_TYPES_FOR, type DocumentContentType, type DocumentKind, type DocumentReviewInput, type VendorDocument } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { staffUsers, vendorDocuments, vendors } from "../../db/schema.js";
import { kickDelivery, queueAlert } from "../../lib/alerts.js";
import { audit } from "../../lib/audit.js";
import { AppError, badRequest, conflict, notFound } from "../../lib/errors.js";
import { sniffType, stripMetadata } from "../../lib/files.js";
import { iso } from "../../lib/params.js";
import { storage } from "../../lib/storage.js";
import { notifyLive } from "../live/live.js";

type Row = typeof vendorDocuments.$inferSelect;
const toDoc = (r: Row, reviewedByName?: string | null): VendorDocument => ({
  kind: r.kind,
  status: r.status,
  contentType: r.contentType as DocumentContentType,
  sizeBytes: r.sizeBytes,
  uploadedAt: iso(r.updatedAt)!,
  reviewNote: r.reviewNote,
  reviewedAt: iso(r.reviewedAt),
  ...(reviewedByName !== undefined ? { reviewedByName } : {}),
});

/** The vendor's documents. staffView adds who reviewed each one. */
export async function listDocuments(vendorId: string, staffView = false): Promise<VendorDocument[]> {
  const rows = await db
    .select({ d: vendorDocuments, by: staffUsers.name })
    .from(vendorDocuments)
    .leftJoin(staffUsers, eq(staffUsers.id, vendorDocuments.reviewedByStaffId))
    .where(eq(vendorDocuments.vendorId, vendorId))
    .orderBy(vendorDocuments.kind);
  return rows.map(({ d, by }) => toDoc(d, staffView ? by : undefined));
}

/**
 * Saves an upload as the vendor's current document of this kind.
 * Checks: size, real file type (from its bytes), the selfie is a photo. Removes photo metadata (location).
 * An approved document can't be replaced from the app. A new upload goes back to "waiting for review".
 */
export async function saveDocument(vendorId: string, kind: DocumentKind, body: unknown) {
  if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest("Choose a file to upload.");
  if (body.length > DOCUMENT_MAX_BYTES) throw new AppError(413, "TOO_LARGE", "The file is too big. Use a file under 8 MB.");
  const type = sniffType(body);
  if (!type || !DOCUMENT_TYPES_FOR[kind].includes(type)) {
    throw badRequest(kind === "SELFIE" ? "The selfie must be a photo (JPG or PNG)." : "Upload a photo (JPG or PNG) or a PDF.");
  }
  const data = stripMetadata(body, type);
  const key = storage.newKey("vendor-docs");
  await storage.put(key, data);

  let oldKey: string | null = null;
  try {
    await db.transaction(async (tx) => {
      const [v] = await tx.select({ status: vendors.status }).from(vendors).where(eq(vendors.id, vendorId)).for("update");
      if (!v) throw notFound("Vendor not found");
      if (v.status === "REJECTED" || v.status === "SUSPENDED") throw conflict("Documents can't be changed now. Please call GizmoCare.");
      const [current] = await tx.select().from(vendorDocuments).where(and(eq(vendorDocuments.vendorId, vendorId), eq(vendorDocuments.kind, kind)));
      if (current?.status === "APPROVED") throw conflict(`Your ${DOCUMENT_KIND_LABELS[kind].toLowerCase()} is already approved. Call GizmoCare to change it.`);
      oldKey = current?.storageKey ?? null;
      const values = { storageKey: key, contentType: type, sizeBytes: data.length, status: "PENDING" as const, reviewNote: null, reviewedAt: null, reviewedByStaffId: null, updatedAt: new Date() };
      if (current) await tx.update(vendorDocuments).set(values).where(eq(vendorDocuments.id, current.id));
      else await tx.insert(vendorDocuments).values({ vendorId, kind, ...values });
      await audit(tx, { vendorId, entity: "vendor", entityId: vendorId, action: "document_upload", data: { kind, type, sizeBytes: data.length } });
    });
  } catch (e) {
    await storage.remove(key); // nothing points at the new file
    throw e;
  }
  if (oldKey) await storage.remove(oldKey);
  await notifyLive({ kind: "vendor", vendorId });
  return listDocuments(vendorId);
}

/** The file itself, for the vendor or for staff. */
export async function readDocumentFile(vendorId: string, kind: DocumentKind) {
  const [row] = await db.select().from(vendorDocuments).where(and(eq(vendorDocuments.vendorId, vendorId), eq(vendorDocuments.kind, kind)));
  if (!row) throw notFound("Not uploaded yet");
  const data = await storage.get(row.storageKey);
  if (!data) throw notFound("The file is missing from storage");
  return { data, contentType: row.contentType };
}

/** Staff: approve or reject one document (a rejection tells the vendor why). */
export async function reviewDocument(vendorId: string, kind: DocumentKind, input: DocumentReviewInput, staffId: string | undefined) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(vendorDocuments).where(and(eq(vendorDocuments.vendorId, vendorId), eq(vendorDocuments.kind, kind))).for("update");
    if (!row) throw notFound("This document hasn't been uploaded yet");
    if (row.status === input.decision) throw badRequest(`It's already ${input.decision.toLowerCase()}`);
    await tx
      .update(vendorDocuments)
      .set({ status: input.decision, reviewNote: input.note || null, reviewedAt: new Date(), reviewedByStaffId: staffId ?? null, updatedAt: new Date() })
      .where(eq(vendorDocuments.id, row.id));
    await audit(tx, { staffId, entity: "vendor", entityId: vendorId, action: "document_review", data: { kind, decision: input.decision, note: input.note } });
    if (input.decision === "REJECTED") await queueAlert(tx, { vendorId, kind: "DOCUMENT_REJECTED", data: { document: kind, note: input.note ?? "" } });
  });
  kickDelivery();
  await notifyLive({ kind: "vendor", vendorId });
  return listDocuments(vendorId, true);
}
