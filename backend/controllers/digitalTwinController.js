const Patient = require("../models/Patient");
const LabResult = require("../models/LabResult");
const { ORGANS, organFor, normalizeTestName } = require("../utils/organMap");
const { derivedValues, DISCLAIMER } = require("../utils/derived");
const { parseValue } = require("../utils/labStatus");

const recordDate = (lab) => lab.date || lab.createdAt || null;
const time = (d) => (d ? new Date(d).getTime() : 0);

// Direction of the last change, ignoring changes under 3% so tiny wobbles read as "steady".
function trendOf(points) {
  const numeric = points.filter((p) => p.value !== null);
  if (numeric.length < 2) return null;
  const prev = numeric[numeric.length - 2].value;
  const last = numeric[numeric.length - 1].value;
  if (prev === 0) return last === 0 ? "steady" : last > 0 ? "up" : "down";
  const change = (last - prev) / Math.abs(prev);
  return Math.abs(change) < 0.03 ? "steady" : change > 0 ? "up" : "down";
}

// The latest result decides a test's state; an organ needs attention when any of its tests'
// latest results is outside range. "unrated" (no range to compare) is never treated as normal.
function organStatus(tests) {
  if (!tests.length) return "nodata";
  if (tests.some((t) => t.latest.status === "high" || t.latest.status === "low")) return "attention";
  if (tests.some((t) => t.latest.status === "normal")) return "normal";
  return "unrated";
}

function buildTwin(patient, labs) {
  const byTest = new Map();
  for (const lab of labs) {
    const key = normalizeTestName(lab.testName);
    if (!key) continue;
    if (!byTest.has(key)) byTest.set(key, []);
    byTest.get(key).push(lab);
  }

  const tests = [...byTest.values()].map((rows) => {
    const sorted = [...rows].sort((a, b) => time(recordDate(a)) - time(recordDate(b)));
    const latest = sorted[sorted.length - 1];
    const history = sorted.map((r) => ({
      date: recordDate(r),
      value: parseValue(r.resultValue),
      resultValue: r.resultValue,
      status: r.status || "unrated"
    }));
    return {
      testName: latest.testName.trim(),
      organ: organFor(latest.testName),
      unit: latest.unit || "",
      latest: {
        resultValue: latest.resultValue,
        status: latest.status || "unrated",
        date: recordDate(latest),
        referenceRange: latest.referenceRange || "",
        refLow: typeof latest.refLow === "number" ? latest.refLow : null,
        refHigh: typeof latest.refHigh === "number" ? latest.refHigh : null,
        hospital: latest.hospital || ""
      },
      history,
      trend: trendOf(history)
    };
  });

  const organs = ORGANS.map((o) => {
    const own = tests.filter((t) => t.organ === o.id).sort((a, b) => a.testName.localeCompare(b.testName));
    return {
      ...o,
      status: organStatus(own),
      attentionCount: own.filter((t) => t.latest.status === "high" || t.latest.status === "low").length,
      lastUpdated: own.reduce((m, t) => (time(t.latest.date) > time(m) ? t.latest.date : m), null),
      tests: own
    };
  });

  return {
    organs,
    otherTests: tests.filter((t) => t.organ === "other").sort((a, b) => a.testName.localeCompare(b.testName)),
    derived: derivedValues(patient, labs),
    disclaimer: DISCLAIMER,
    generatedAt: new Date().toISOString()
  };
}

// GET /api/digitaltwin/:aadhaar — the patient themselves, or a doctor they've approved
exports.getDigitalTwin = async (req, res) => {
  try {
    const aadhaar = req.targetAadhaar;
    const patient = await Patient.findOne({ aadhaar_id: aadhaar });
    if (!patient) return res.status(404).json({ message: "Patient not found ❌" });
    const labs = await LabResult.find({ aadhaar });
    res.json(buildTwin(patient, labs));
  } catch (err) {
    console.error("❌ DIGITAL TWIN ERROR:", err.message);
    res.status(500).json({ message: "Couldn't build the digital twin ❌" });
  }
};

exports.buildTwin = buildTwin;
