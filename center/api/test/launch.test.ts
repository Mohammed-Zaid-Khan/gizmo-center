import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import request from "supertest";
import type { PublicCatalog } from "@gizmocare/shared";
import { pool } from "../src/db/client.js";
import { app, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent;

describe("customer Step 6: company details", () => {
  before(async () => {
    await resetDatabase();
    admin = await loginAs("admin@test.local");
    manager = await loginAs("manager@test.local");
  });
  after(() => pool.end());

  it("admins save the company's legal details; the public catalog shows them", async () => {
    let cat = (await request(app).get("/public/catalog")).body as PublicCatalog;
    assert.deepEqual(cat.company, { legalName: "", address: "", email: "" });
    const bad = await admin.patch("/settings").send({ supportEmail: "not-an-email" });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.details.supportEmail);
    assert.equal((await manager.patch("/settings").send({ companyLegalName: "X" })).status, 403);
    const ok = await admin.patch("/settings").send({ companyLegalName: "  GizmoCare Services Pvt Ltd ", companyAddress: "12, MG Road, Bengaluru 560001", supportEmail: "help@gizmocare.in" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.settings.companyLegalName, "GizmoCare Services Pvt Ltd", "trimmed");
    cat = (await request(app).get("/public/catalog")).body as PublicCatalog;
    assert.deepEqual(cat.company, { legalName: "GizmoCare Services Pvt Ltd", address: "12, MG Road, Bengaluru 560001", email: "help@gizmocare.in" });
  });
});
