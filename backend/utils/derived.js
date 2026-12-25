// Values worked out from the record with published formulas. They are informational, never a
// diagnosis: each comes with the formula, the inputs it used, and where the formula comes from.
// When an input is missing the value is not guessed — the result says what is missing instead.

const { normalizeTestName } = require("./organMap");
const { parseValue } = require("./labStatus");

const CITATIONS = {
  ckdEpi2021: {
    text: "Inker LA, Eneanya ND, Coresh J, et al. New creatinine- and cystatin C–based equations to estimate GFR without race. N Engl J Med. 2021;385:1737–1749.",
    url: "https://doi.org/10.1056/NEJMoa2102953"
  },
  kdigo2012: {
    text: "KDIGO 2012 Clinical Practice Guideline for the Evaluation and Management of Chronic Kidney Disease. Kidney Int Suppl. 2013;3(1):1–150.",
    url: "https://kdigo.org/guidelines/ckd-evaluation-and-management/"
  },
  whoBmi: {
    text: "World Health Organization. Obesity: preventing and managing the global epidemic. WHO Technical Report Series 894. Geneva: WHO; 2000.",
    url: "https://iris.who.int/handle/10665/42330"
  },
  whoAsianBmi: {
    text: "WHO Expert Consultation. Appropriate body-mass index for Asian populations and its implications for policy and intervention strategies. Lancet. 2004;363:157–163.",
    url: "https://doi.org/10.1016/S0140-6736(03)15268-3"
  }
};

const DISCLAIMER = "Calculated from your record for information only — not a diagnosis. Discuss results with a doctor.";

// "DD/MM/YYYY" (how registration stores it) or "YYYY-MM-DD" -> Date | null
function parseDob(dob) {
  const s = String(dob || "").trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return validDate(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  return null;
}

function validDate(y, mo, d) {
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date : null;
}

// Whole years between two dates
function ageAt(dob, at) {
  const birth = parseDob(dob);
  const when = new Date(at);
  if (!birth || Number.isNaN(when.getTime())) return null;
  let age = when.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday =
    when.getUTCMonth() < birth.getUTCMonth() ||
    (when.getUTCMonth() === birth.getUTCMonth() && when.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

const recordDate = (lab) => lab.date || lab.createdAt || null;
const time = (d) => (d ? new Date(d).getTime() : 0);

// Serum creatinine only: not urine creatinine, clearance, or the albumin/creatinine ratio.
function isSerumCreatinine(testName) {
  const n = normalizeTestName(testName);
  return /creatinine/.test(n) && !/urine|clearance|ratio|albumin|\bacr\b/.test(n);
}

// -> { mgdl, assumed } or null. µmol/L is converted with 88.4 µmol/L per mg/dL (NIDDK).
function creatinineMgDl(lab) {
  const v = parseValue(lab.resultValue);
  if (v === null || v <= 0) return null;
  const unit = String(lab.unit || "").toLowerCase().replace(/\s/g, "");
  if (/[uµμ]mol/.test(unit)) return { mgdl: v / 88.4, assumed: false };
  if (/mg\/dl|mg%|mgdl/.test(unit)) return { mgdl: v, assumed: false };
  // No unit: mg/dL values for creatinine are small, µmol/L values are large; outside that, don't guess.
  if (!unit && v <= 20) return { mgdl: v, assumed: true };
  return null;
}

// CKD-EPI 2021 (race-free), serum creatinine in mg/dL, adults only.
function ckdEpi2021(scrMgDl, age, sex) {
  const female = sex === "female";
  const kappa = female ? 0.7 : 0.9;
  const alpha = female ? -0.241 : -0.302;
  const r = scrMgDl / kappa;
  return 142 * Math.pow(Math.min(r, 1), alpha) * Math.pow(Math.max(r, 1), -1.2) * Math.pow(0.9938, age) * (female ? 1.012 : 1);
}

// KDIGO 2012 GFR categories (mL/min/1.73 m²)
function gfrCategory(egfr) {
  if (egfr >= 90) return { code: "G1", label: "Normal or high" };
  if (egfr >= 60) return { code: "G2", label: "Mildly decreased" };
  if (egfr >= 45) return { code: "G3a", label: "Mildly to moderately decreased" };
  if (egfr >= 30) return { code: "G3b", label: "Moderately to severely decreased" };
  if (egfr >= 15) return { code: "G4", label: "Severely decreased" };
  return { code: "G5", label: "Kidney failure range" };
}

function egfrFor(patient, labs) {
  const base = {
    id: "egfr",
    name: "eGFR (kidney filtration)",
    unit: "mL/min/1.73 m²",
    formula: "CKD-EPI 2021 creatinine equation (race-free)",
    citations: [CITATIONS.ckdEpi2021, CITATIONS.kdigo2012]
  };

  const creatinine = labs
    .filter((l) => isSerumCreatinine(l.testName) && creatinineMgDl(l))
    .sort((a, b) => time(recordDate(b)) - time(recordDate(a)))[0];

  const sex = patient && (patient.sex === "female" || patient.sex === "male") ? patient.sex : null;
  const age = creatinine && patient ? ageAt(patient.dob, recordDate(creatinine) || Date.now()) : null;

  const missing = [];
  if (!creatinine) missing.push("a serum creatinine result");
  if (!sex) missing.push("sex (in My Account)");
  if (creatinine && age === null) missing.push("date of birth");
  if (missing.length) return { ...base, available: false, missing };
  if (age < 18) return { ...base, available: false, notApplicable: "The CKD-EPI equation is for adults (18 and over)." };

  const { mgdl, assumed } = creatinineMgDl(creatinine);
  const value = Math.round(ckdEpi2021(mgdl, age, sex));
  const category = gfrCategory(value);

  return {
    ...base,
    available: true,
    value,
    category,
    inputs: {
      creatinine: `${creatinine.resultValue}${creatinine.unit ? ` ${creatinine.unit}` : ""}${assumed ? " (unit assumed mg/dL)" : ""}`,
      creatinineDate: recordDate(creatinine),
      age,
      sex
    },
    note:
      "One result can't diagnose kidney disease: KDIGO defines CKD by changes lasting over 3 months, and G1–G2 alone are not CKD without other signs of kidney damage."
  };
}

function bmiFor(patient) {
  const base = {
    id: "bmi",
    name: "Body mass index (BMI)",
    unit: "kg/m²",
    formula: "weight (kg) ÷ height (m)²",
    citations: [CITATIONS.whoBmi, CITATIONS.whoAsianBmi]
  };

  const h = patient && Number(patient.heightCm);
  const w = patient && Number(patient.weightKg);
  const missing = [];
  if (!h) missing.push("height (in My Account)");
  if (!w) missing.push("weight (in My Account)");
  if (missing.length) return { ...base, available: false, missing };

  const age = patient ? ageAt(patient.dob, Date.now()) : null;
  if (age !== null && age < 18) {
    return { ...base, available: false, notApplicable: "Under 18, BMI is read against age-and-sex growth charts, not adult categories." };
  }

  const value = Math.round((w / Math.pow(h / 100, 2)) * 10) / 10;
  const who =
    value < 18.5 ? "Underweight" : value < 25 ? "Normal range" : value < 30 ? "Pre-obese (overweight)" : "Obese";
  const asian =
    value < 18.5 ? "Underweight" : value < 23 ? "Lower risk" : value < 27.5 ? "Increased risk" : "High risk";

  return {
    ...base,
    available: true,
    value,
    category: { code: who, label: `WHO: ${who} · Asian action points: ${asian}` },
    inputs: { heightCm: h, weightKg: w, measuredAt: patient.measurementsUpdatedAt || null },
    note: "For Asian populations, WHO suggests public-health action at a BMI of 23 and 27.5, lower than the international cut-offs."
  };
}

function derivedValues(patient, labs) {
  return [egfrFor(patient, labs || []), bmiFor(patient)];
}

module.exports = { derivedValues, ckdEpi2021, gfrCategory, ageAt, parseDob, isSerumCreatinine, creatinineMgDl, CITATIONS, DISCLAIMER };
