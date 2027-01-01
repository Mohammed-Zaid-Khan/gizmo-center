import { and, asc, desc, eq, ilike, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import {
  amcRef,
  bookingRef,
  customerStage,
  indiaNow,
  type AmcContractRow,
  type AmcContractStatus,
  type AmcPlanInput,
  type AmcPlanRow,
  type AmcSellInput,
  type AmcVisitInput,
  type CustomerAmcBuyInput,
  type CustomerAmcContract,
  type CustomerBookingItem,
  type PublicAmcPlan,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { amcContracts, amcPlans, areas, customers, leads, services } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { assertServicesExist } from "../../lib/checks.js";
import { AppError, badRequest, conflict, notFound } from "../../lib/errors.js";
import { iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";
import { checkServiceAndArea, createLead } from "../leads/leads.service.js";

/**
 * AMC plans (customer Step 4).
 * A plan is a product (price, visits a year, fee GizmoCare pays the vendor per visit). A contract is one
 * customer's purchase, with the plan's numbers copied in. Each service visit is a normal lead tagged with
 * the contract: no visit charge, no credits, the vendor earns the fee (rules 21l–21n).
 */

const todayIndia = () => indiaNow().date;

/* ---------- plans ---------- */

const planSelect = () =>
  db
    .select({
      p: amcPlans,
      serviceCode: services.code,
      serviceName: services.name,
      activeContracts: sql<number>`(select count(*) from ${amcContracts} c where c.plan_id = ${amcPlans.id} and c.status = 'ACTIVE' and c.end_date >= ${todayIndia()}::date)::int`,
    })
    .from(amcPlans)
    .innerJoin(services, eq(services.id, amcPlans.serviceId));

type PlanSel = Awaited<ReturnType<ReturnType<typeof planSelect>["execute"]>>[number];
const toPlan = (r: PlanSel): AmcPlanRow => ({
  id: r.p.id,
  name: r.p.name,
  serviceId: r.p.serviceId,
  serviceCode: r.serviceCode,
  serviceName: r.serviceName,
  audience: r.p.audience as AmcPlanRow["audience"],
  pricePaise: r.p.pricePaise,
  visitsPerYear: r.p.visitsPerYear,
  durationMonths: r.p.durationMonths,
  vendorFeePaise: r.p.vendorFeePaise,
  description: r.p.description,
  isActive: r.p.isActive,
  activeContracts: r.activeContracts,
});

export async function listPlans(): Promise<AmcPlanRow[]> {
  return (await planSelect().orderBy(asc(amcPlans.pricePaise))).map(toPlan);
}

export async function publicPlans(): Promise<PublicAmcPlan[]> {
  const rows = await planSelect()
    .where(and(eq(amcPlans.isActive, true), eq(services.isActive, true)))
    .orderBy(asc(amcPlans.pricePaise));
  return rows.map((r) => {
    const { vendorFeePaise: _fee, isActive: _a, activeContracts: _c, ...rest } = toPlan(r);
    return rest;
  });
}

export async function createPlan(input: AmcPlanInput, staffId?: string) {
  await assertServicesExist(db, [input.serviceId]);
  const [p] = await db.insert(amcPlans).values(input).returning();
  await audit(db, { staffId, entity: "amc_plan", entityId: p!.id, action: "create", data: input });
  return p!.id;
}

export async function updatePlan(id: string, input: AmcPlanInput, staffId?: string) {
  await assertServicesExist(db, [input.serviceId]);
  const [p] = await db
    .update(amcPlans)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(amcPlans.id, id))
    .returning({ id: amcPlans.id });
  if (!p) throw notFound("Plan not found");
  await audit(db, { staffId, entity: "amc_plan", entityId: id, action: "update", data: input });
}

/* ---------- contracts ---------- */

const visitsUsedSql = sql<number>`(select count(*) from ${leads} l where l.amc_contract_id = ${amcContracts.id} and l.status not in ('CANCELLED', 'EXPIRED'))::int`;

const contractSelect = () =>
  db
    .select({ c: amcContracts, serviceCode: services.code, serviceName: services.name, customerName: customers.name, customerPhone: customers.phone, areaName: areas.name, visitsUsed: visitsUsedSql })
    .from(amcContracts)
    .innerJoin(services, eq(services.id, amcContracts.serviceId))
    .innerJoin(customers, eq(customers.id, amcContracts.customerId))
    .innerJoin(areas, eq(areas.id, amcContracts.areaId));

type ContractSel = Awaited<ReturnType<ReturnType<typeof contractSelect>["execute"]>>[number];

/** ACTIVE contracts past their end date are shown as EXPIRED (no background job needed). */
export function contractStatus(c: { status: string; endDate: string | null }): AmcContractStatus {
  if (c.status === "ACTIVE" && c.endDate && c.endDate < todayIndia()) return "EXPIRED";
  return c.status as AmcContractStatus;
}

const toContract = (r: ContractSel): AmcContractRow => ({
  id: r.c.id,
  ref: amcRef(r.c.id),
  status: contractStatus(r.c),
  planName: r.c.planName,
  serviceCode: r.serviceCode,
  serviceName: r.serviceName,
  pricePaise: r.c.pricePaise,
  visitsPerYear: r.c.visitsPerYear,
  visitsUsed: r.visitsUsed,
  vendorFeePaise: r.c.vendorFeePaise,
  customerName: r.customerName,
  customerPhone: r.customerPhone,
  areaName: r.areaName,
  addressLine: r.c.addressLine,
  deviceNote: r.c.deviceNote,
  startDate: r.c.startDate,
  endDate: r.c.endDate,
  paidHow: (r.c.paidHow as AmcContractRow["paidHow"]) ?? null,
  paymentReference: r.c.paymentReference,
  cancelReason: r.c.cancelReason,
  createdAt: iso(r.c.createdAt)!,
});

export async function listContracts(q: { status?: AmcContractStatus | "all"; search?: string }): Promise<AmcContractRow[]> {
  const where: SQL[] = [];
  const today = todayIndia();
  if (q.status === "ACTIVE") where.push(sql`${amcContracts.status} = 'ACTIVE' and ${amcContracts.endDate} >= ${today}::date`);
  else if (q.status === "EXPIRED") where.push(sql`${amcContracts.status} = 'ACTIVE' and ${amcContracts.endDate} < ${today}::date`);
  else if (q.status && q.status !== "all") where.push(eq(amcContracts.status, q.status));
  if (q.search) where.push(or(ilike(customers.name, `%${q.search}%`), ilike(customers.phone, `%${q.search.replace(/\D/g, "")}%`))!);
  const rows = await contractSelect()
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(amcContracts.createdAt))
    .limit(200);
  return rows.map(toContract);
}

export async function getContract(id: string): Promise<AmcContractRow> {
  const [r] = await contractSelect().where(eq(amcContracts.id, id));
  if (!r) throw notFound("AMC plan not found");
  return toContract(r);
}

/** Dates for a plan starting today (India time): e.g. 23 Dec 2026 → 22 Dec 2027 for 12 months. */
export function contractDates(durationMonths: number, start = todayIndia()) {
  const [y, m, d] = start.split("-").map(Number) as [number, number, number];
  const end = new Date(Date.UTC(y, m - 1 + durationMonths, d) - 86_400_000).toISOString().slice(0, 10);
  return { startDate: start, endDate: end };
}

async function planForSale(tx: Tx, planId: string, areaId: string) {
  const [plan] = await tx.select().from(amcPlans).where(eq(amcPlans.id, planId));
  if (!plan) throw badRequest("Some fields are not valid", { planId: ["This plan doesn't exist"] });
  if (!plan.isActive) throw badRequest("Some fields are not valid", { planId: ["This plan isn't on sale right now"] });
  await checkServiceAndArea(tx, plan.serviceId, areaId);
  return plan;
}

/** Same phone = same customer; a new customer gets the name given. */
async function customerFor(tx: Tx, phone: string, name: string) {
  const [c] = await tx.select().from(customers).where(eq(customers.phone, phone));
  if (c) return c;
  const [made] = await tx.insert(customers).values({ phone, name }).returning();
  return made!;
}

/**
 * The website: makes (or updates) the customer's unpaid contract for this plan. It becomes ACTIVE only
 * when the online payment is confirmed (payments.service).
 */
export async function customerStartPurchase(phone: string, input: CustomerAmcBuyInput): Promise<string> {
  return db.transaction(async (tx) => {
    const plan = await planForSale(tx, input.planId, input.areaId);
    const customer = await customerFor(tx, phone, input.name);
    const snapshot = {
      planName: plan.name,
      serviceId: plan.serviceId,
      pricePaise: plan.pricePaise,
      visitsPerYear: plan.visitsPerYear,
      durationMonths: plan.durationMonths,
      vendorFeePaise: plan.vendorFeePaise,
      areaId: input.areaId,
      addressLine: input.addressLine,
      deviceNote: input.deviceNote,
    };
    const [pending] = await tx
      .select({ id: amcContracts.id })
      .from(amcContracts)
      .where(and(eq(amcContracts.customerId, customer.id), eq(amcContracts.planId, plan.id), eq(amcContracts.status, "PENDING_PAYMENT")))
      .for("update");
    if (pending) {
      await tx.update(amcContracts).set({ ...snapshot, updatedAt: new Date() }).where(eq(amcContracts.id, pending.id));
      return pending.id;
    }
    const [c] = await tx.insert(amcContracts).values({ customerId: customer.id, planId: plan.id, ...snapshot }).returning({ id: amcContracts.id });
    return c!.id;
  });
}

/** Center: a plan sold on a phone call and paid to GizmoCare directly. Active from today. */
export async function staffSell(input: AmcSellInput, staffId?: string): Promise<string> {
  return db.transaction(async (tx) => {
    const plan = await planForSale(tx, input.planId, input.areaId);
    const customer = await customerFor(tx, input.phone, input.name);
    const [c] = await tx
      .insert(amcContracts)
      .values({
        customerId: customer.id,
        planId: plan.id,
        planName: plan.name,
        serviceId: plan.serviceId,
        pricePaise: plan.pricePaise,
        visitsPerYear: plan.visitsPerYear,
        durationMonths: plan.durationMonths,
        vendorFeePaise: plan.vendorFeePaise,
        areaId: input.areaId,
        addressLine: input.addressLine,
        deviceNote: input.deviceNote,
        status: "ACTIVE",
        ...contractDates(plan.durationMonths),
        paidAt: new Date(),
        paidHow: "OFFLINE",
        paymentReference: input.reference,
        createdByStaffId: staffId ?? null,
      })
      .returning({ id: amcContracts.id });
    await audit(tx, { staffId, entity: "amc_contract", entityId: c!.id, action: "sell", data: { planId: plan.id, pricePaise: plan.pricePaise, reference: input.reference } });
    return c!.id;
  });
}

/** Center: the customer paid an unpaid plan another way (cash, UPI to GizmoCare). */
export async function activateOffline(id: string, reference: string, staffId?: string) {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(amcContracts).where(eq(amcContracts.id, id)).for("update");
    if (!c) throw notFound("AMC plan not found");
    if (c.status !== "PENDING_PAYMENT") throw conflict("Only plans waiting for payment can be marked paid.");
    await tx
      .update(amcContracts)
      .set({ status: "ACTIVE", ...contractDates(c.durationMonths), paidAt: new Date(), paidHow: "OFFLINE", paymentReference: reference, updatedAt: new Date() })
      .where(eq(amcContracts.id, id));
    await audit(tx, { staffId, entity: "amc_contract", entityId: id, action: "activate", data: { reference } });
  });
}

/** Activation after a confirmed online payment (called by payments.service inside its transaction). */
export async function activateOnline(tx: Tx, id: string, providerPaymentId: string) {
  const [c] = await tx.select().from(amcContracts).where(eq(amcContracts.id, id));
  await tx
    .update(amcContracts)
    .set({ status: "ACTIVE", ...contractDates(c!.durationMonths), paidAt: new Date(), paidHow: "ONLINE", paymentReference: providerPaymentId, updatedAt: new Date() })
    .where(eq(amcContracts.id, id));
  await audit(tx, { entity: "amc_contract", entityId: id, action: "paid_online", data: { providerPaymentId, pricePaise: c!.pricePaise } });
}

/** Center: stops a plan. Open visits stay as they are; refunds are done in the payment dashboard. */
export async function cancelContract(id: string, reason: string, staffId?: string) {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(amcContracts).where(eq(amcContracts.id, id)).for("update");
    if (!c) throw notFound("AMC plan not found");
    if (c.status === "CANCELLED") throw conflict("This plan is already cancelled.");
    await tx.update(amcContracts).set({ status: "CANCELLED", cancelReason: reason, updatedAt: new Date() }).where(eq(amcContracts.id, id));
    await audit(tx, { staffId, entity: "amc_contract", entityId: id, action: "cancel", data: { reason } });
  });
}

/* ---------- the customer's plans and visits ---------- */

export async function customerContracts(phone: string): Promise<CustomerAmcContract[]> {
  const rows = await contractSelect()
    .where(and(eq(customers.phone, phone), notInArray(amcContracts.status, ["CANCELLED"])))
    .orderBy(desc(amcContracts.createdAt));
  const ids = rows.map((r) => r.c.id);
  const visitRows = ids.length
    ? await db
        .select({ id: leads.id, contractId: leads.amcContractId, serviceCode: services.code, serviceName: services.name, areaName: areas.name, requestedDate: leads.requestedDate, timeSlot: leads.timeSlot, status: leads.status, jobStatus: leads.jobStatus, createdAt: leads.createdAt })
        .from(leads)
        .innerJoin(services, eq(services.id, leads.serviceId))
        .innerJoin(areas, eq(areas.id, leads.areaId))
        .where(inArray(leads.amcContractId, ids))
        .orderBy(desc(leads.createdAt))
    : [];
  return rows
    .map(toContract)
    .map((c) => {
      const visits: CustomerBookingItem[] = visitRows
        .filter((v) => v.contractId === c.id)
        .map((v) => ({ id: v.id, ref: bookingRef(v.id), serviceCode: v.serviceCode, serviceName: v.serviceName, areaName: v.areaName, requestedDate: v.requestedDate, timeSlot: v.timeSlot, stage: customerStage(v.status, v.jobStatus), createdAt: iso(v.createdAt)! }));
      const open = visits.find((v) => !["COMPLETED", "CANCELLED", "NOT_BOOKED", "NOT_REPAIRED"].includes(v.stage));
      const visitsLeft = Math.max(0, c.visitsPerYear - c.visitsUsed);
      const { vendorFeePaise: _f, customerName: _n, customerPhone: _p, paymentReference: _r, cancelReason: _c, ...rest } = c;
      return { ...rest, visitsLeft, canBookVisit: c.status === "ACTIVE" && visitsLeft > 0 && !open, openVisitId: open?.id ?? null, visits };
    });
}

/** Books one of the plan's service visits: a normal lead (Center inbox), tagged AMC. */
export async function bookAmcVisit(phone: string, contractId: string, input: AmcVisitInput): Promise<string> {
  const [c] = await contractSelect().where(and(eq(amcContracts.id, contractId), eq(customers.phone, phone)));
  if (!c) throw notFound("We couldn't find this plan.");
  return createLead(
    {
      customer: { name: c.customerName, phone, email: null },
      serviceId: c.c.serviceId,
      areaId: c.c.areaId,
      problemText: `AMC service visit (${c.c.planName})${c.c.deviceNote ? `: ${c.c.deviceNote}` : ""}${input.note ? `. ${input.note}` : ""}`,
      addressLine: c.c.addressLine,
      requestedDate: input.requestedDate,
      timeSlot: input.timeSlot,
      source: "WEB",
    },
    {
      customer: true,
      amc: {
        contractId,
        // checked with the plan row locked, so two visits booked at once can't both slip through
        check: async (tx) => {
          const [locked] = await tx.select().from(amcContracts).where(eq(amcContracts.id, contractId)).for("update");
          const status = contractStatus(locked!);
          if (status !== "ACTIVE") throw new AppError(409, "PLAN_NOT_ACTIVE", status === "EXPIRED" ? "This plan has ended. Renew it to book more visits." : "This plan isn't active yet.");
          if (locked!.endDate && input.requestedDate > locked!.endDate) throw badRequest("Some fields are not valid", { requestedDate: [`Your plan ends on ${locked!.endDate}. Pick a day before that.`] });
          const [{ used, open }] = (await tx
            .select({
              used: sql<number>`count(*) filter (where ${leads.status} not in ('CANCELLED', 'EXPIRED'))::int`,
              open: sql<number>`count(*) filter (where ${leads.status} = 'NEW' or (${leads.status} in ('TRANSFERRED', 'IN_HOUSE') and ${leads.jobStatus} not in ('COMPLETED', 'NOT_REPAIRED')))::int`,
            })
            .from(leads)
            .where(eq(leads.amcContractId, contractId))) as [{ used: number; open: number }];
          if (open > 0) throw new AppError(409, "VISIT_OPEN", "You already have a service visit booked on this plan. Book the next one after it's done.");
          if (used >= locked!.visitsPerYear) throw new AppError(409, "NO_VISITS_LEFT", "All the visits on this plan are used. Call us if you need another visit.");
        },
      },
    },
  );
}
