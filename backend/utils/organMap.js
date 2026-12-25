// Maps lab test names to the organ system they mainly describe, for the digital twin body view.
// Names on Indian lab reports vary a lot ("S. Creatinine", "SGPT (ALT)", "Glycated Haemoglobin"),
// so names are normalised first and matched against ordered rules. Order matters: the first rule that
// matches wins (e.g. "Glycated Haemoglobin" must be metabolic, not blood; "Microalbumin" must be
// kidney, not liver). Anything unmatched goes to "other" and is still shown, just not on the body.

const ORGANS = [
  { id: "thyroid", name: "Thyroid" },
  { id: "heart", name: "Heart & lipids" },
  { id: "liver", name: "Liver" },
  { id: "metabolic", name: "Blood sugar (pancreas)" },
  { id: "kidney", name: "Kidneys" },
  { id: "blood", name: "Blood" }
];

const RULES = [
  ["metabolic", /\bhba1c\b|\bhb a1c\b|\ba1c\b|glycated|glycosylated/],
  ["metabolic", /glucose|\bfbs\b|\bppbs\b|\brbs\b|blood sugar|\binsulin\b/],
  ["kidney", /\begfr\b|glomerular/],
  ["kidney", /micro ?albumin|albumin creatinine|\bacr\b/],
  ["kidney", /creatinine/],
  ["kidney", /\burea\b|\bbun\b|uric acid/],
  ["kidney", /sodium|potassium|chloride|electrolyte/],
  ["liver", /\balt\b|sgpt|alanine/],
  ["liver", /\bast\b|sgot|aspartate/],
  ["liver", /alkaline phosphatase|\balp\b|\bggt\b|gamma glutamyl/],
  ["liver", /bilirubin|albumin|total protein|globulin|\ba g ratio\b/],
  ["heart", /cholesterol|\bldl\b|\bhdl\b|\bvldl\b|triglyceride|lipoprotein/],
  ["heart", /troponin|\bck mb\b|\bcpk\b/],
  ["thyroid", /\btsh\b|thyroid|\bt3\b|\bt4\b|\bft3\b|\bft4\b|thyroxine|triiodothyronine/],
  ["blood", /haemoglobin|hemoglobin|\bhb\b|\bhgb\b/],
  ["blood", /\brbc\b|red blood|erythrocyte|\bwbc\b|\btlc\b|white blood|leu[ck]ocyte/],
  ["blood", /platelet|\bplt\b|haematocrit|hematocrit|\bpcv\b|\bhct\b/],
  ["blood", /\bmcv\b|\bmch\b|\bmchc\b|\brdw\b/],
  ["blood", /neutrophil|lymphocyte|monocyte|eosinophil|basophil/],
  ["blood", /\besr\b|sedimentation|ferritin|\biron\b|\btibc\b|transferrin/]
];

function normalizeTestName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(s|serum|plasma|blood)\s+/, "");
}

// -> organ id ("kidney", "liver", ...) or "other"
function organFor(testName) {
  const n = normalizeTestName(testName);
  if (!n) return "other";
  for (const [organ, re] of RULES) if (re.test(n)) return organ;
  return "other";
}

module.exports = { ORGANS, organFor, normalizeTestName };
