const express = require("express");
const router = express.Router();
const { getDigitalTwin } = require("../controllers/digitalTwinController");
const { requireAuth, requirePatientAccess, audit, fromParams } = require("../middleware/auth");

// GET the digital twin (organ view + derived values) — the patient themselves, or a doctor they've approved
router.get("/:aadhaar", requireAuth, requirePatientAccess(fromParams), audit("view_record"), getDigitalTwin);

module.exports = router;
