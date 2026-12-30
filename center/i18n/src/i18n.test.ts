import assert from "node:assert/strict";
import { it } from "node:test";
import { alertText, createCustomerT, createT, CUSTOMER_MESSAGES, MESSAGES, missingKeys } from "./index";
import { customerEn } from "./customer-en";

it("fills in values and falls back safely", () => {
  const t = createT("en");
  assert.equal(t("login.codeSentTo", { length: 6, phone: "+91 98450 12345" }), "We sent a 6-digit code to +91 98450 12345.");
  assert.equal(createT("xx")("nav.home"), "Home", "unknown language → English");
  assert.equal(createT(null)("nav.jobs"), "Jobs");
});

it("every language has every English key and placeholder", () => {
  for (const [locale, messages] of Object.entries(MESSAGES)) assert.deepEqual(missingKeys(messages), [], `${locale} is missing text`);
  assert.deepEqual(missingKeys({ nav: { home: "x" } }).slice(0, 2), ["common.appName", "common.continue"]);
  assert.ok(missingKeys({ ...MESSAGES.en, login: { ...MESSAGES.en.login, codeSentTo: "no placeholders" } }).some((k) => k.includes("{phone}")));
});

it("builds alert texts, with document names in the vendor's language", () => {
  const t = createT("en");
  assert.deepEqual(alertText(t, "NEW_JOB", { service: "Air conditioners", area: "HSR Layout", when: "Wed, 23 Dec, 12 – 3 pm" }), {
    title: "New job: Air conditioners",
    body: "HSR Layout · Wed, 23 Dec, 12 – 3 pm. Open the app to see the customer's details.",
  });
  assert.equal(alertText(t, "DOCUMENT_REJECTED", { document: "ADDRESS_PROOF", note: "Cut off" }).title, "Please upload your address proof again");
});


it("customer website text: every language complete, values filled in", () => {
  for (const [locale, messages] of Object.entries(CUSTOMER_MESSAGES)) assert.deepEqual(missingKeys(messages, customerEn), [], `${locale} is missing customer text`);
  const t = createCustomerT("en");
  assert.equal(t("amc.from", { price: "₹1,999" }), "from ₹1,999 a year");
  assert.equal(createCustomerT("xx")("stage.FINDING.label"), "Finding a technician");
  assert.deepEqual(Object.keys(CUSTOMER_MESSAGES).sort(), ["en", "hi", "kn"]);
  assert.equal(createCustomerT("hi")("amc.from", { price: "₹1,999" }), "₹1,999 सालाना से");
  assert.equal(createCustomerT("kn")("store.fewLeft", { count: 3 }), "3 ಮಾತ್ರ ಉಳಿದಿವೆ");
});

it("Hindi and Kannada are really translated (no English left behind by copy-paste)", () => {
  const flat = (o: unknown, p = ""): [string, string][] =>
    Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v] as [string, string]] : flat(v, `${p}${k}.`)));
  const en = new Map(flat(customerEn));
  // same as English is fine only for names, codes and number-only labels
  const allowed = /^(common\.brand|verify\.phonePlaceholder|bill\.qty|store\.mrp|footer\.(company|rights)|servicePage\.AC\.short)$/;
  for (const lang of ["hi", "kn"] as const) {
    const same = flat(CUSTOMER_MESSAGES[lang]).filter(([k, v]) => en.get(k) === v && !allowed.test(k)).map(([k]) => k);
    assert.deepEqual(same, [], `${lang} still has English text`);
  }
});
