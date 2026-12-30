import { Router, type CookieOptions } from "express";
import { rateLimit } from "express-rate-limit";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  bookingRef,
  CUSTOMER_CANCEL_REASON_LABELS,
  customerBookingSchema,
  customerCancelSchema,
  customerProfileSchema,
  customerRescheduleSchema,
  type CustomerCancelInput,
  type CustomerProfileInput,
  type CustomerRescheduleInput,
  customerOtpRequestSchema,
  customerOtpVerifySchema,
  customerStage,
  MAX_BOOKING_DAYS_AHEAD,
  MAX_OPEN_BOOKINGS,
  OTP_RESEND_SECONDS,
  type CustomerBookingDetail,
  type CustomerBookingInput,
  type CustomerBookingItem,
  type CustomerOtpVerifyInput,
  type PublicCatalog,
  paymentVerifySchema,
  testPaymentSchema,
  type PaymentVerifyInput,
  complaintCreateSchema,
  type ComplaintCreateInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { areas, customers, leads, services } from "../../db/schema.js";
import { env, isProd } from "../../lib/env.js";
import { AppError, notFound, unauthorized } from "../../lib/errors.js";
import { idParam, iso } from "../../lib/params.js";
import { getSettings } from "../../lib/settings.js";
import { customerTokenFrom, requireCustomer } from "../../middleware/customerAuth.js";
import { validate } from "../../middleware/validate.js";
import { cancelWaitingLead, checkBookingTime, checkServiceAndArea, createLead, rescheduleWaitingLead } from "../leads/leads.service.js";
import { checkOtp, issueOtp } from "../vendor-auth/otp.service.js";
import { billFor, technicianFor, timelineFor } from "./customer-view.js";
import { applyPayment, assertOwnOrder, canPayOnline, markFailed, onlinePaymentsFor, startCheckout } from "../payments/payments.service.js";
import { checkoutSignatureOk, makeTestPayment } from "../../lib/payments.js";
import { amcContracts, paymentOrders } from "../../db/schema.js";
import { complaintForLead, createComplaint } from "../complaints/complaints.routes.js";
import { createCustomerSession, CUSTOMER_COOKIE, customerMe, deleteCustomerSession } from "./customer-auth.service.js";

const cookieOptions: CookieOptions = { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" };

const limiter = (windowMinutes: number, limit: number, message: string) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: env.NODE_ENV === "test" ? 200 : limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "TOO_MANY_ATTEMPTS", message } },
  });
const sendLimiter = limiter(15, 20, "Too many code requests from this network. Try again in 15 minutes.");
const verifyLimiter = limiter(15, 20, "Too many tries. Try again in 15 minutes.");
function verifyLimiterLoose() {
  return limiter(15, 120, "Too many requests. Try again in a few minutes.");
}
const bookingLimiter = limiter(60, 10, "Too many bookings from this network. Please call us to book.");

/* ---------- /public: what the website shows before anyone logs in ---------- */

export const publicRouter = Router();

publicRouter.get("/catalog", async (_req, res) => {
  const [svc, ars, settings] = await Promise.all([
    db
      .select({ id: services.id, code: services.code, name: services.name, visitChargePaise: services.visitChargePaise })
      .from(services)
      .where(eq(services.isActive, true))
      .orderBy(asc(services.name)),
    db.select({ id: areas.id, name: areas.name, pincode: areas.pincode }).from(areas).where(eq(areas.isActive, true)).orderBy(asc(areas.name)),
    getSettings(),
  ]);
  const order = ["MOBILE", "COMPUTER", "AC", "REFRIGERATOR"];
  const catalog: PublicCatalog = {
    services: svc.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code)),
    areas: ars,
    maxDaysAhead: MAX_BOOKING_DAYS_AHEAD,
    supportPhone: settings.supportPhone,
    company: { legalName: settings.companyLegalName, address: settings.companyAddress, email: settings.supportEmail },
    now: new Date().toISOString(),
  };
  res.set("Cache-Control", "public, max-age=60");
  res.json(catalog);
});

/**
 * Checks a booking form before the customer verifies their number, so mistakes (a slot that's over,
 * a switched-off area) show up first. Creates nothing.
 */
publicRouter.post("/booking-check", verifyLimiterLoose(), validate({ body: customerBookingSchema }), async (_req, res) => {
  const b = res.locals.body as CustomerBookingInput;
  checkBookingTime(b.requestedDate, b.timeSlot);
  await checkServiceAndArea(db, b.serviceId, b.areaId);
  res.json({ ok: true });
});

/* ---------- /customer-auth: verify the mobile number ---------- */

export const customerAuthRouter = Router();

customerAuthRouter.post("/otp", sendLimiter, validate({ body: customerOtpRequestSchema }), async (req, res) => {
  const { phone } = res.locals.body as { phone: string };
  await issueOtp(phone, "CUSTOMER_LOGIN", req.ip);
  res.json({ ok: true, resendAfterSeconds: OTP_RESEND_SECONDS });
});

customerAuthRouter.post("/verify", verifyLimiter, validate({ body: customerOtpVerifySchema }), async (req, res) => {
  const { phone, code } = res.locals.body as CustomerOtpVerifyInput;
  if (!(await checkOtp(phone, "CUSTOMER_LOGIN", code))) throw unauthorized("That code is wrong or has expired. Check the SMS, or ask for a new code.");
  // someone else was logged in on this phone: end their session, don't just overwrite the cookie
  const earlier: unknown = req.cookies?.[CUSTOMER_COOKIE];
  if (typeof earlier === "string") await deleteCustomerSession(earlier);
  const { token, expiresAt } = await createCustomerSession(phone, { ip: req.ip, userAgent: req.get("user-agent") });
  res.cookie(CUSTOMER_COOKIE, token, { ...cookieOptions, expires: expiresAt });
  res.json({ me: await customerMe(phone) });
});

customerAuthRouter.post("/logout", async (req, res) => {
  const token = customerTokenFrom(req);
  if (token) await deleteCustomerSession(token);
  res.clearCookie(CUSTOMER_COOKIE, cookieOptions);
  res.json({ ok: true });
});

/* ---------- /customer: the logged-in customer ---------- */

export const customerRouter = Router();
customerRouter.use(requireCustomer);

customerRouter.get("/me", async (_req, res) => {
  res.json({ me: await customerMe(res.locals.customerPhone!) });
});

const bookingSelect = () =>
  db
    .select({
      id: leads.id,
      serviceCode: services.code,
      serviceName: services.name,
      visitChargePaise: services.visitChargePaise,
      areaName: areas.name,
      pincode: areas.pincode,
      requestedDate: leads.requestedDate,
      timeSlot: leads.timeSlot,
      status: leads.status,
      jobStatus: leads.jobStatus,
      problemText: leads.problemText,
      addressLine: leads.addressLine,
      createdAt: leads.createdAt,
      assignedVendorId: leads.assignedVendorId,
      assignedInHouseTechId: leads.assignedInHouseTechId,
      vendorTechnicianId: leads.vendorTechnicianId,
      amcPlanName: amcContracts.planName,
    })
    .from(leads)
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .innerJoin(services, eq(services.id, leads.serviceId))
    .innerJoin(areas, eq(areas.id, leads.areaId))
    .leftJoin(amcContracts, eq(amcContracts.id, leads.amcContractId));

type BookingRow = Awaited<ReturnType<ReturnType<typeof bookingSelect>["execute"]>>[number];

const toItem = (r: BookingRow): CustomerBookingItem => ({
  id: r.id,
  ref: bookingRef(r.id),
  serviceCode: r.serviceCode,
  serviceName: r.serviceName,
  areaName: r.areaName,
  requestedDate: r.requestedDate,
  timeSlot: r.timeSlot,
  stage: customerStage(r.status, r.jobStatus),
  createdAt: iso(r.createdAt)!,
});

/** Every booking made with this phone number: on the website and by phone call to GizmoCare. */
customerRouter.get("/bookings", async (_req, res) => {
  const rows = await bookingSelect().where(eq(customers.phone, res.locals.customerPhone!)).orderBy(desc(leads.createdAt)).limit(100);
  res.json({ bookings: rows.map(toItem) });
});

async function bookingDetail(phone: string, id: string): Promise<CustomerBookingDetail> {
  const [r] = await bookingSelect()
    .where(and(eq(leads.id, id), eq(customers.phone, phone)))
    .limit(1);
  // someone else's booking looks exactly like one that doesn't exist
  if (!r) throw notFound("We couldn't find this booking.");
  const waiting = r.status === "NEW";
  const [technician, bill, timeline, online, complaint] = await Promise.all([technicianFor(r), billFor(r.id), timelineFor(r.id), onlinePaymentsFor(r.id), complaintForLead(r.id)]);
  return {
    ...toItem(r),
    problemText: r.problemText,
    addressLine: r.addressLine,
    pincode: r.pincode,
    // AMC visits: the plan covers the visit charge
    visitChargePaise: r.amcPlanName ? 0 : r.visitChargePaise,
    amcPlanName: r.amcPlanName ?? null,
    canCancel: waiting,
    canReschedule: waiting,
    canPayOnline: canPayOnline(r, bill),
    paymentNeedsReview: online.some((o) => o.status === "NEEDS_REVIEW"),
    technician,
    bill,
    timeline,
    canComplain: r.status === "TRANSFERRED" && !!r.assignedVendorId && !complaint,
    complaint: complaint && { reason: complaint.reason, status: complaint.status, createdAt: complaint.createdAt },
  };
}

customerRouter.get("/bookings/:id", async (req, res) => {
  res.json({ booking: await bookingDetail(res.locals.customerPhone!, idParam(req)) });
});

customerRouter.post("/bookings", bookingLimiter, validate({ body: customerBookingSchema }), async (_req, res) => {
  const phone = res.locals.customerPhone!;
  const b = res.locals.body as CustomerBookingInput;
  const id = await createLead(
    {
      customer: { name: b.name, phone, email: b.email },
      serviceId: b.serviceId,
      areaId: b.areaId,
      problemText: b.problemText,
      addressLine: b.addressLine,
      requestedDate: b.requestedDate,
      timeSlot: b.timeSlot,
      source: "WEB",
    },
    { customer: true, maxOpenForCustomer: MAX_OPEN_BOOKINGS },
  );
  res.status(201).json({ booking: await bookingDetail(phone, id), me: await customerMe(phone) });
});


/** Only the customer's own booking (someone else's looks like "not found"). */
const ownBooking = (phone: string) => async (lead: typeof leads.$inferSelect) => {
  const [c] = await db.select({ phone: customers.phone }).from(customers).where(eq(customers.id, lead.customerId));
  if (c?.phone !== phone) throw notFound("We couldn't find this booking.");
};

customerRouter.post("/bookings/:id/cancel", validate({ body: customerCancelSchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { reason, note } = res.locals.body as CustomerCancelInput;
  const words = `Customer cancelled on the website: ${CUSTOMER_CANCEL_REASON_LABELS[reason]}${note ? ` (${note})` : ""}`;
  await cancelWaitingLead(id, words, { customer: true }, ownBooking(phone));
  res.json({ booking: await bookingDetail(phone, id) });
});

/** Report a problem with the vendor's work on this booking (once per booking). */
customerRouter.post("/bookings/:id/complaint", validate({ body: complaintCreateSchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  await createComplaint(id, res.locals.body as ComplaintCreateInput, { customer: true }, ownBooking(phone));
  res.status(201).json({ booking: await bookingDetail(phone, id) });
});

customerRouter.post("/bookings/:id/reschedule", validate({ body: customerRescheduleSchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  await rescheduleWaitingLead(id, res.locals.body as CustomerRescheduleInput, { customer: true }, ownBooking(phone));
  res.json({ booking: await bookingDetail(phone, id) });
});

/** Name and email. Makes the customer record if they haven't booked yet. New bookings use the saved name. */
customerRouter.patch("/me", validate({ body: customerProfileSchema }), async (_req, res) => {
  const phone = res.locals.customerPhone!;
  const { name, email } = res.locals.body as CustomerProfileInput;
  await db
    .insert(customers)
    .values({ phone, name, email: email ?? null })
    .onConflictDoUpdate({ target: customers.phone, set: { name, email: email ?? null, updatedAt: new Date() } });
  res.json({ me: await customerMe(phone) });
});

/* ---------- online payment (customer Step 3) ---------- */

const payLimiter = limiter(15, 30, "Too many payment attempts. Try again in a few minutes.");

/** Opens a payment for the bill's exact total. The website then shows the provider's payment window. */
customerRouter.post("/bookings/:id/pay", payLimiter, async (req, res) => {
  res.json({ checkout: await startCheckout(idParam(req), res.locals.customerPhone!) });
});

async function orderForBooking(phone: string, leadId: string, orderId: string) {
  await bookingDetail(phone, leadId); // 404 unless it's the customer's own booking
  const [order] = await db.select({ leadId: paymentOrders.leadId }).from(paymentOrders).where(eq(paymentOrders.providerOrderId, orderId));
  assertOwnOrder(order?.leadId, leadId);
}

/** The payment window's signed "paid" reply. The signature proves it came from the provider. */
customerRouter.post("/bookings/:id/pay/verify", payLimiter, validate({ body: paymentVerifySchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { orderId, paymentId, signature } = res.locals.body as PaymentVerifyInput;
  await orderForBooking(phone, id, orderId);
  if (!checkoutSignatureOk(orderId, paymentId, signature)) throw new AppError(400, "BAD_SIGNATURE", "We couldn't confirm this payment. If money was taken, it will be checked and refunded or applied automatically.");
  const result = await applyPayment(orderId, paymentId, "checkout");
  res.json({ result, booking: await bookingDetail(phone, id) });
});

/** Development only (test driver): finishes a test payment as if the provider had replied. */
customerRouter.post("/bookings/:id/pay/test-complete", payLimiter, validate({ body: testPaymentSchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { orderId, outcome } = res.locals.body as { orderId: string; outcome: "success" | "fail" };
  const payment = makeTestPayment(orderId); // 404 unless the test driver is on (never in production)
  await orderForBooking(phone, id, orderId);
  if (outcome === "fail") {
    await markFailed(orderId);
    res.json({ result: "FAILED", booking: await bookingDetail(phone, id) });
    return;
  }
  const result = await applyPayment(orderId, payment.paymentId, "checkout");
  res.json({ result, booking: await bookingDetail(phone, id) });
});
