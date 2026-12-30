import assert from "node:assert/strict";
import { test } from "node:test";
import { safeError, safeRequest } from "../src/lib/logger.js";

const PHONE = "9886011111";

test("never logs what a request's query string says", () => {
  const out = safeRequest({
    url: `/customers/lookup?phone=${PHONE}`,
    query: { phone: PHONE },
    headers: { referer: `http://localhost:3000/leads?q=${PHONE}` },
  });
  assert.equal(out.url, "/customers/lookup");
  assert.ok(!JSON.stringify(out).includes(PHONE));
});

test("never logs the values of a failed database query", () => {
  const err = Object.assign(new Error(`Failed query: select 1\nparams: ${PHONE}`), { query: "select 1", params: [PHONE] });
  const out = safeError(err);
  assert.equal(out.message, "Failed query: select 1");
  assert.ok(!JSON.stringify(out).includes(PHONE));
});
