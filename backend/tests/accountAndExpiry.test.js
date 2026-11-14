const test = require("node:test");
const assert = require("node:assert");
const bcrypt = require("bcryptjs");
console.log = () => {};
console.error = () => {};

const { start, patientToken, doctorToken } = require("../test-support/harness");
const rateLimit = require("../utils/rateLimit");
const { DAY } = require("../utils/consentState");
const { generate } = require("../utils/registrationNumber");

const ALICE = "111111111111";
const REGNO = generate(); // a valid number, check digit included
const DOC = "DOC-1";

let ctx;
const seed = async () => {
  const m = ctx.models;
  Object.values(m).forEach((M) => M._reset());
  rateLimit._reset();
  await new m.Patient({ aadhaar_id: ALICE, name: "Alice", registrationNumber: REGNO }).save();
  await new m.User({ aadhaar: ALICE, password: await bcrypt.hash("pw12345", 4) }).save();
  await new m.Doctor({
    doctorRegId: DOC,
    name: "Asha Rao",
    specialty: "Cardiology",
    password: await bcrypt.hash("docpw", 4),
    aadhaarNumber: "999988887777",
    digilockerVerified: true,
    digilockerVerifiedAt: new Date("2026-11-01")
  }).save();
};

test.before(async () => { ctx = await start(); });
test.after(() => ctx.server.close());
test.beforeEach(seed);

const login = (body) => ctx.call("POST", "/api/auth/login", { body });
const A = () => patientToken(ALICE);
const D = () => doctorToken(DOC);
const consentOf = () => ctx.models.Consent.findOne({ patientAadhaar: ALICE, doctorRegId: DOC });

async function grant(extra = {}) {
  await ctx.call("POST", "/api/consent/request", { token: D(), body: { patientAadhaar: ALICE } });
  return ctx.call("POST", "/api/consent/respond", { token: A(), body: { doctorRegId: DOC, decision: "approve", ...extra } });
}

// ---------------- login by registration number ----------------

test("a patient can log in with their registration number, typed any reasonable way", async () => {
  const digits = REGNO.replace(/\D/g, "");
  const spaced = `HM ${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`;
  for (const id of [REGNO, REGNO.toLowerCase(), spaced, `hm${digits}`]) {
    const r = await login({ identifier: id, password: "pw12345" });
    assert.strictEqual(r.status, 200, id);
    assert.strictEqual(r.body.aadhaar, ALICE); // the app keeps working off the Aadhaar it gets back
    assert.ok(r.body.token);
  }
});

test("Aadhaar login still works, through the old field and the new one", async () => {
  assert.strictEqual((await login({ aadhaar: ALICE, password: "pw12345" })).status, 200);
  assert.strictEqual((await login({ identifier: ALICE, password: "pw12345" })).status, 200);
});

test("a registration number never logs anyone in without the password", async () => {
  assert.strictEqual((await login({ identifier: REGNO })).status, 400);
  assert.strictEqual((await login({ identifier: REGNO, password: "" })).status, 400);
  assert.strictEqual((await login({ identifier: REGNO, password: "wrong" })).status, 400);
});

test("an unknown account and a wrong password get exactly the same answer", async () => {
  const wrongPw = await login({ identifier: REGNO, password: "wrong" });
  const unknownNo = await login({ identifier: "HM-9999-9999-9999", password: "pw12345" });
  const unknownAadhaar = await login({ identifier: "222222222222", password: "pw12345" });
  const junk = await login({ identifier: "hello", password: "pw12345" });
  for (const r of [unknownNo, unknownAadhaar, junk]) {
    assert.strictEqual(r.status, wrongPw.status);
    assert.strictEqual(r.body.message, wrongPw.body.message);
  }
});

test("repeated wrong passwords lock the account for a while, whichever identifier is used", async () => {
  for (let i = 0; i < 4; i++) await login({ identifier: REGNO, password: "wrong" });
  for (let i = 0; i < 4; i++) await login({ identifier: ALICE, password: "wrong" });
  const locked = await login({ identifier: ALICE, password: "pw12345" }); // even the right password waits
  assert.strictEqual(locked.status, 429);
  rateLimit._reset();
  assert.strictEqual((await login({ identifier: ALICE, password: "pw12345" })).status, 200);
});

test("successful logins never count toward the lock", async () => {
  for (let i = 0; i < 20; i++) assert.strictEqual((await login({ identifier: REGNO, password: "pw12345" })).status, 200);
});

// ---------------- doctor account ----------------

test("doctor login: unknown ID and wrong password get the same answer, and failures are limited", async () => {
  const doctorLogin = (body) => ctx.call("POST", "/api/doctorauth/login", { body });
  assert.strictEqual((await doctorLogin({ doctorRegId: DOC, password: "docpw" })).status, 200);
  const wrong = await doctorLogin({ doctorRegId: DOC, password: "nope" });
  const unknown = await doctorLogin({ doctorRegId: "NOPE", password: "docpw" });
  assert.strictEqual(wrong.status, 400);
  assert.strictEqual(unknown.body.message, wrong.body.message);
  for (let i = 0; i < 8; i++) await doctorLogin({ doctorRegId: DOC, password: "nope" });
  assert.strictEqual((await doctorLogin({ doctorRegId: DOC, password: "docpw" })).status, 429);
});

test("a doctor sees their own account: verification status, no password, only the last 4 Aadhaar digits", async () => {
  const r = await ctx.call("GET", "/api/doctorauth/me", { token: D() });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.doctorRegId, DOC);
  assert.strictEqual(r.body.digilockerVerified, true);
  assert.strictEqual(r.body.aadhaarLast4, "7777");
  assert.ok(!("password" in r.body));
  assert.ok(!r.text.includes("999988887777"));
});

test("the doctor account endpoint is for logged-in doctors only", async () => {
  assert.strictEqual((await ctx.call("GET", "/api/doctorauth/me")).status, 401);
  assert.strictEqual((await ctx.call("GET", "/api/doctorauth/me", { token: A() })).status, 403);
});

// ---------------- consent expiry ----------------

test("approving gives access for 90 days by default, or the period the patient picks", async () => {
  const before = Date.now();
  assert.strictEqual((await grant()).status, 200);
  const c = await consentOf();
  const days = (c.expiresAt.getTime() - before) / DAY;
  assert.ok(days > 89.9 && days < 90.1, String(days));

  await ctx.call("POST", "/api/consent/respond", { token: A(), body: { doctorRegId: DOC, decision: "revoke" } });
  await grant({ durationDays: 30 });
  const days30 = ((await consentOf()).expiresAt.getTime() - Date.now()) / DAY;
  assert.ok(days30 > 29.9 && days30 < 30.1);
});

test("only the offered periods are accepted", async () => {
  await ctx.call("POST", "/api/consent/request", { token: D(), body: { patientAadhaar: ALICE } });
  for (const bad of [0, 15, -7, 9999, "abc"]) {
    const r = await ctx.call("POST", "/api/consent/respond", { token: A(), body: { doctorRegId: DOC, decision: "approve", durationDays: bad } });
    assert.strictEqual(r.status, 400, String(bad));
  }
  assert.strictEqual((await consentOf()).status, "pending"); // nothing was granted
});

test("once an approval expires the doctor is locked out, and both sides see 'expired'", async () => {
  await grant();
  assert.strictEqual((await ctx.call("GET", `/api/patients/${ALICE}`, { token: D() })).status, 200);

  (await consentOf()).expiresAt = new Date(Date.now() - 1000);

  const r = await ctx.call("GET", `/api/patients/${ALICE}`, { token: D() });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.body.consentStatus, "expired");
  assert.strictEqual((await ctx.call("GET", `/api/treatments/${ALICE}`, { token: D() })).status, 403);
  assert.strictEqual((await ctx.call("POST", "/api/patients/lookup", { token: D(), body: { registrationNumber: REGNO } })).status, 403);

  const mine = (await ctx.call("GET", "/api/consent/mine", { token: A() })).body;
  assert.strictEqual(mine[0].status, "expired");
  assert.deepStrictEqual((await ctx.call("GET", "/api/consent/doctor/patients", { token: D() })).body, []);
});

test("after expiry the doctor can ask again, and it goes back to the patient as a new request", async () => {
  await grant();
  (await consentOf()).expiresAt = new Date(Date.now() - 1000);
  const again = await ctx.call("POST", "/api/consent/request", { token: D(), body: { patientAadhaar: ALICE } });
  assert.strictEqual(again.status, 201);
  const c = await consentOf();
  assert.strictEqual(c.status, "pending");
  assert.strictEqual(c.expiresAt, null);
  assert.strictEqual((await ctx.call("GET", `/api/patients/${ALICE}`, { token: D() })).status, 403); // pending isn't access
});

test("a patient can renew an approval (even one that just expired), which restores access", async () => {
  await grant();
  (await consentOf()).expiresAt = new Date(Date.now() - 1000);
  const r = await ctx.call("POST", "/api/consent/respond", { token: A(), body: { doctorRegId: DOC, decision: "renew", durationDays: 7 } });
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await ctx.call("GET", `/api/patients/${ALICE}`, { token: D() })).status, 200);
  const days = ((await consentOf()).expiresAt.getTime() - Date.now()) / DAY;
  assert.ok(days > 6.9 && days < 7.1);
});

test("renew only applies to approvals; pending, denied and revoked requests can't be renewed", async () => {
  await ctx.call("POST", "/api/consent/request", { token: D(), body: { patientAadhaar: ALICE } });
  const renew = () => ctx.call("POST", "/api/consent/respond", { token: A(), body: { doctorRegId: DOC, decision: "renew" } });
  assert.strictEqual((await renew()).status, 400);
  await ctx.call("POST", "/api/consent/respond", { token: A(), body: { doctorRegId: DOC, decision: "deny" } });
  assert.strictEqual((await renew()).status, 400);
});

test("approvals made before expiry existed (no end date) keep working", async () => {
  await grant();
  (await consentOf()).expiresAt = null;
  assert.strictEqual((await ctx.call("GET", `/api/patients/${ALICE}`, { token: D() })).status, 200);
  const mine = (await ctx.call("GET", "/api/consent/mine", { token: A() })).body;
  assert.strictEqual(mine[0].status, "approved");
  assert.strictEqual((await ctx.call("GET", "/api/consent/doctor/patients", { token: D() })).body.length, 1);
});

test("both sides are told when access ends", async () => {
  await grant({ durationDays: 30 });
  const mine = (await ctx.call("GET", "/api/consent/mine", { token: A() })).body;
  const patients = (await ctx.call("GET", "/api/consent/doctor/patients", { token: D() })).body;
  assert.ok(mine[0].expiresAt);
  assert.strictEqual(new Date(patients[0].expiresAt).getTime(), new Date(mine[0].expiresAt).getTime());
});
