const express = require("express");
const router = express.Router();

const { registerDoctor, loginDoctor, getMe } = require("../controllers/doctorAuthController");
const { requireAuth, requireRole } = require("../middleware/auth");

router.post("/register", registerDoctor);
router.post("/login", loginDoctor);
router.get("/me", requireAuth, requireRole("doctor"), getMe);

module.exports = router;
