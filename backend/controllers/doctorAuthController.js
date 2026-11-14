const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Doctor = require("../models/Doctor");
const { isVerifiedFor } = require("../utils/verificationStore");
const { JWT_SECRET } = require("../config/jwt");
const { tooMany, isLimited } = require("../utils/rateLimit");
const limits = require("../config/limits");

const LOGIN_FAILED = "Incorrect Doctor Registration ID or password ❌";

// ================= REGISTER =================
exports.registerDoctor = async (req, res) => {
  try {
    const { name, doctorRegId, specialty, phone, email, password, aadhaarNumber } = req.body;

    if (!name || !doctorRegId || !password) {
      return res.status(400).json({
        message: "Name, Doctor Registration ID and Password are required ❌"
      });
    }

    const existingDoctor = await Doctor.findOne({ doctorRegId });
    if (existingDoctor) {
      return res.status(400).json({
        message: "A doctor with this Registration ID already exists ❌"
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const verified = aadhaarNumber ? isVerifiedFor(aadhaarNumber, { name }) : false;

    const newDoctor = new Doctor({
      name,
      doctorRegId,
      specialty: specialty || "",
      phone: phone || "",
      email: email || "",
      password: hashedPassword,
      aadhaarNumber: aadhaarNumber || "",
      digilockerVerified: verified,
      digilockerVerifiedAt: verified ? new Date() : null
    });

    await newDoctor.save();

    res.status(201).json({ message: "Doctor registered successfully ✅" });
  } catch (err) {
    console.error("❌ DOCTOR REGISTER ERROR:", err);
    res.status(500).json({ message: err.message || "Server error ❌" });
  }
};

// ================= LOGIN =================
exports.loginDoctor = async (req, res) => {
  try {
    const { doctorRegId, password } = req.body;

    if (!doctorRegId || !password) {
      return res.status(400).json({ message: "All fields required ❌" });
    }

    const accountKey = `doclogin:acct:${String(doctorRegId).trim().toUpperCase()}`;
    const ipKey = `login:ip:${req.ip}`;
    if (isLimited(accountKey, limits.loginFailuresPerAccount) || isLimited(ipKey, limits.loginFailuresPerIp)) {
      return res.status(429).json({ message: "Too many failed attempts ❌ — wait 15 minutes and try again" });
    }

    const doctor = await Doctor.findOne({ doctorRegId });
    const isMatch = doctor ? await bcrypt.compare(String(password), doctor.password) : false;
    if (!isMatch) {
      tooMany(accountKey, limits.loginFailuresPerAccount);
      tooMany(ipKey, limits.loginFailuresPerIp);
      return res.status(400).json({ message: LOGIN_FAILED });
    }

    const token = jwt.sign(
      { id: doctor._id, doctorRegId: doctor.doctorRegId, role: "doctor" },
      JWT_SECRET,
      { expiresIn: "1d" }
    );

    res.json({
      message: "Login successful ✅",
      token,
      doctorRegId: doctor.doctorRegId,
      name: doctor.name,
      specialty: doctor.specialty
    });
  } catch (err) {
    console.error("❌ DOCTOR LOGIN ERROR:", err);
    res.status(500).json({ message: err.message || "Server error ❌" });
  }
};

// ================= MY ACCOUNT =================
// The logged-in doctor's own account details. Never the password, and only the last four Aadhaar digits.
// "digilockerVerified" means the doctor's IDENTITY was confirmed through DigiLocker; it says nothing
// about their medical registration, which they typed in themselves.
exports.getMe = async (req, res) => {
  try {
    const doctor = await Doctor.findOne({ doctorRegId: req.user.doctorRegId });
    if (!doctor) return res.status(404).json({ message: "Doctor not found ❌" });
    res.json({
      name: doctor.name,
      doctorRegId: doctor.doctorRegId,
      specialty: doctor.specialty || "",
      phone: doctor.phone || "",
      email: doctor.email || "",
      aadhaarLast4: doctor.aadhaarNumber ? String(doctor.aadhaarNumber).slice(-4) : "",
      digilockerVerified: !!doctor.digilockerVerified,
      digilockerVerifiedAt: doctor.digilockerVerifiedAt || null,
      createdAt: doctor.createdAt || null
    });
  } catch (err) {
    console.error("❌ DOCTOR ME ERROR:", err);
    res.status(500).json({ message: err.message || "Server error ❌" });
  }
};
