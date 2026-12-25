const test = require("node:test");
const assert = require("node:assert");
console.log = () => {};
console.error = () => {};

const { start, patientToken, doctorToken } = require("../test-support/harness");
const rateLimit = require("../utils/rateLimit");
const { organFor } = require("../utils/organMap");
const { ckdEpi2021, gfrCategory, ageAt, creatinineMgDl, isSerumCreatinine } = require("../utils/derived");

const ALICE = "111111111111";
const BOB = "222222222222";
const DOC = "DOC-1";

let ctx;
const lab = (testName, resultValue, unit, status, date, extra = {}) =>
  new ctx.models.LabResult({ aadhaar: ALICE, testName, resultValue, unit, status, date: new Date(date), referenceRange: "", ...extra }).save();

test.before(async () => { ctx = await start(); });
test.after(() => ctx.server.close());
test.beforeEach(async () => {
  Object.values(ctx.models).forEach((M) => M._reset());
  rateLimit._reset();
  await new ctx.models.Patient({ aadhaar_id: ALICE, name: "Alice", dob: "15/06/1976" }).save();
  await new ctx.models.Patient({ aadhaar_id: BOB, name: "Bob", dob: "01/01/1990" }).save();
});

const A = () => patientToken(ALICE);
const twin = (token, who = ALICE) => ctx.call("GET", `/api/digitaltwin/${who}`, { token });
const organ = (body, id) => body.organs.find((o) => o.id === id);
const derived = (body, id) => body.derived.find((d) => d.id === id);

// ---------------- formulas ----------------

test("CKD-EPI 2021 gives the values of the published equation", () => {
  assert.strictEqual(Math.round(ckdEpi2021(1.0, 50, "female")), 69);
  assert.strictEqual(Math.round(ckdEpi2021(1.0, 50, "male")), 92);
  // lower creatinine gives a higher eGFR, older age a lower one
  assert.ok(ckdEpi2021(0.7, 50, "female") > ckdEpi2021(1.0, 50, "female"));
  assert.ok(ckdEpi2021(1.0, 70, "male") < ckdEpi2021(1.0, 50, "male"));
});

test("KDIGO GFR categories at their boundaries", () => {
  assert.deepStrictEqual([90, 89, 60, 59, 45, 44, 30, 29, 15, 14].map((v) => gfrCategory(v).code),
    ["G1", "G2", "G2", "G3a", "G3a", "G3b", "G3b", "G4", "G4", "G5"]);
});

test("creatinine units: µmol/L is converted, a missing unit is assumed only when plainly mg/dL", () => {
  assert.strictEqual(creatinineMgDl({ resultValue: "88.4", unit: "µmol/L" }).mgdl, 1);
  assert.strictEqual(creatinineMgDl({ resultValue: "88.4", unit: "umol/l" }).mgdl, 1);
  assert.deepStrictEqual(creatinineMgDl({ resultValue: "1.1", unit: "mg/dL" }), { mgdl: 1.1, assumed: false });
  assert.deepStrictEqual(creatinineMgDl({ resultValue: "1.1", unit: "" }), { mgdl: 1.1, assumed: true });
  assert.strictEqual(creatinineMgDl({ resultValue: "95", unit: "" }), null); // could be µmol/L: don't guess
  assert.strictEqual(creatinineMgDl({ resultValue: "abc", unit: "mg/dL" }), null);
});

test("only serum creatinine feeds eGFR", () => {
  assert.ok(isSerumCreatinine("S. Creatinine"));
  assert.ok(isSerumCreatinine("Creatinine"));
  for (const n of ["Urine Creatinine", "Creatinine Clearance", "Albumin/Creatinine Ratio"]) assert.ok(!isSerumCreatinine(n), n);
});

test("age counts whole years and respects the birthday", () => {
  assert.strictEqual(ageAt("15/06/1976", "2026-06-14"), 49);
  assert.strictEqual(ageAt("15/06/1976", "2026-06-15"), 50);
  assert.strictEqual(ageAt("1976-06-15", "2026-12-01"), 50);
  assert.strictEqual(ageAt("31/02/1976", "2026-01-01"), null); // not a real date
  assert.strictEqual(ageAt("", "2026-01-01"), null);
});

test("test names on Indian reports land on the right organ", () => {
  const cases = {
    "S. Creatinine": "kidney", "Blood Urea": "kidney", "Uric Acid": "kidney", "Microalbumin": "kidney", "eGFR": "kidney",
    "SGPT (ALT)": "liver", "SGOT": "liver", "Total Bilirubin": "liver", "Serum Albumin": "liver", "Alkaline Phosphatase": "liver",
    "LDL Cholesterol": "heart", "Triglycerides": "heart", "HDL": "heart",
    "TSH": "thyroid", "Free T4": "thyroid",
    "Haemoglobin": "blood", "Hb": "blood", "Platelet Count": "blood", "Total WBC Count": "blood", "MCHC": "blood",
    "Glycated Haemoglobin (HbA1c)": "metabolic", "HbA1c": "metabolic", "Fasting Blood Sugar": "metabolic", "Glucose (PP)": "metabolic",
    "Vitamin D": "other", "Vitamin B12": "other", "": "other"
  };
  for (const [name, want] of Object.entries(cases)) assert.strictEqual(organFor(name), want, name);
});

// ---------------- the twin endpoint ----------------

test("an organ needs attention when any test's LATEST result is out of range", async () => {
  await lab("S. Creatinine", "1.6", "mg/dL", "high", "2026-01-10");
  await lab("Haemoglobin", "10.1", "g/dL", "low", "2026-01-10");
  await lab("Haemoglobin", "13.2", "g/dL", "normal", "2026-06-10"); // recovered since
  await lab("TSH", "2.1", "mIU/L", "normal", "2026-06-10");

  const r = await twin(A());
  assert.strictEqual(r.status, 200);
  assert.strictEqual(organ(r.body, "kidney").status, "attention");
  assert.strictEqual(organ(r.body, "kidney").attentionCount, 1);
  assert.strictEqual(organ(r.body, "blood").status, "normal");
  assert.strictEqual(organ(r.body, "thyroid").status, "normal");
  assert.strictEqual(organ(r.body, "liver").status, "nodata");

  const hb = organ(r.body, "blood").tests[0];
  assert.strictEqual(hb.history.length, 2);
  assert.strictEqual(hb.latest.resultValue, "13.2");
  assert.strictEqual(hb.trend, "up");
});

test("results with no reference range are 'unrated', never shown as normal", async () => {
  await lab("SGPT", "35", "U/L", "unrated", "2026-03-01");
  const r = await twin(A());
  assert.strictEqual(organ(r.body, "liver").status, "unrated");
});

test("tests that fit no organ are still returned", async () => {
  await lab("Vitamin D", "18", "ng/mL", "low", "2026-03-01");
  const r = await twin(A());
  assert.strictEqual(r.body.otherTests.length, 1);
  assert.strictEqual(r.body.otherTests[0].testName, "Vitamin D");
});

test("eGFR says what's missing instead of guessing, and appears once the inputs exist", async () => {
  await lab("S. Creatinine", "1.0", "mg/dL", "normal", "2026-06-15");
  let r = await twin(A());
  let e = derived(r.body, "egfr");
  assert.strictEqual(e.available, false);
  assert.ok(e.missing.some((m) => /sex/.test(m)));

  const put = await ctx.call("PUT", `/api/patients/${ALICE}`, { token: A(), body: { sex: "female" } });
  assert.strictEqual(put.status, 200);

  r = await twin(A());
  e = derived(r.body, "egfr");
  assert.strictEqual(e.available, true);
  assert.strictEqual(e.value, 69); // 50-year-old woman (age at the test date), creatinine 1.0
  assert.strictEqual(e.category.code, "G2");
  assert.strictEqual(e.inputs.age, 50);
  assert.ok(e.citations.length >= 1 && e.citations.every((c) => c.text && c.url));
});

test("eGFR uses the most recent serum creatinine, not urine creatinine", async () => {
  const p = await ctx.models.Patient.findOne({ aadhaar_id: ALICE });
  p.sex = "male";
  await p.save();
  await lab("S. Creatinine", "2.0", "mg/dL", "high", "2025-01-01");
  await lab("S. Creatinine", "1.0", "mg/dL", "normal", "2026-06-15");
  await lab("Urine Creatinine", "120", "mg/dL", "unrated", "2026-07-01");
  const e = derived((await twin(A())).body, "egfr");
  assert.strictEqual(e.value, 92);
});

test("BMI from height and weight, with WHO and Asian categories", async () => {
  let b = derived((await twin(A())).body, "bmi");
  assert.strictEqual(b.available, false);
  assert.strictEqual(b.missing.length, 2);

  await ctx.call("PUT", `/api/patients/${ALICE}`, { token: A(), body: { heightCm: 170, weightKg: 70 } });
  b = derived((await twin(A())).body, "bmi");
  assert.strictEqual(b.available, true);
  assert.strictEqual(b.value, 24.2);
  assert.match(b.category.label, /WHO: Normal range/);
  assert.match(b.category.label, /Asian action points: Increased risk/);
});

test("measurements are validated, and null clears them", async () => {
  const put = (body) => ctx.call("PUT", `/api/patients/${ALICE}`, { token: A(), body });
  for (const bad of [{ sex: "other" }, { heightCm: 20 }, { heightCm: "tall" }, { weightKg: 0 }, { weightKg: 900 }]) {
    assert.strictEqual((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.strictEqual((await put({ sex: "Female", heightCm: "162.37", weightKg: 58 })).status, 200);
  let p = await ctx.models.Patient.findOne({ aadhaar_id: ALICE });
  assert.strictEqual(p.sex, "female");
  assert.strictEqual(p.heightCm, 162.4);
  assert.ok(p.measurementsUpdatedAt instanceof Date);

  assert.strictEqual((await put({ weightKg: null })).status, 200);
  p = await ctx.models.Patient.findOne({ aadhaar_id: ALICE });
  assert.strictEqual(p.weightKg, null);
  assert.strictEqual(p.heightCm, 162.4); // untouched
});

test("same access rules as the record: login, own record only, doctors need consent", async () => {
  assert.strictEqual((await twin(undefined)).status, 401);
  assert.strictEqual((await twin(A(), BOB)).status, 403); // another patient's twin

  const D = doctorToken(DOC);
  assert.strictEqual((await twin(D)).status, 403); // no consent
  await new ctx.models.Consent({ patientAadhaar: ALICE, doctorRegId: DOC, status: "approved", requestedAt: new Date(), respondedAt: new Date(), expiresAt: null }).save();
  assert.strictEqual((await twin(D)).status, 200);

  // a doctor can view but not change the patient's measurements
  const put = await ctx.call("PUT", `/api/patients/${ALICE}`, { token: D, body: { heightCm: 180 } });
  assert.strictEqual(put.status, 403);
});

test("the twin response doesn't carry the Aadhaar number", async () => {
  await lab("TSH", "2.1", "mIU/L", "normal", "2026-06-10");
  const r = await twin(A());
  assert.ok(!r.text.includes(ALICE));
});
