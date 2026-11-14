const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Patient = require("../models/Patient");
const { isVerifiedFor } = require("../utils/verificationStore");
const { JWT_SECRET } = require("../config/jwt");
const {
  generateUnique,
  normalize: normalizeRegistrationNumber,
  isValid: isValidRegistrationNumber
} = require("../utils/registrationNumber");
const { tooMany, isLimited } = require("../utils/rateLimit");
const limits = require("../config/limits");

// Creates the patient with a freshly issued registration number. Two sign-ups racing for the same
// number is vanishingly unlikely, but the unique index would reject the loser, so try again.
async function createPatientWithNumber(fields) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const registrationNumber = await generateUnique(async (n) => !!(await Patient.findOne({ registrationNumber: n })));
    try {
      const patient = new Patient({ ...fields, registrationNumber });
      await patient.save();
      return patient;
    } catch (err) {
      const clashOnNumber = err && err.code === 11000 && err.keyPattern && err.keyPattern.registrationNumber;
      if (!clashOnNumber) throw err;
    }
  }
  throw new Error("Couldn't issue a registration number — please try again");
}

// ================= REGISTER =================
exports.register = async (req, res) => {
  try {
    console.log("REGISTER HIT");

    const { aadhaar, password, name, mobile, email, address, dob } = req.body;

    // ✅ validation
    if (!aadhaar || !password || !name) {
      return res.status(400).json({
        message: "Name, Aadhaar & Password required ❌"
      });
    }

    if (aadhaar.length !== 12) {
      return res.status(400).json({
        message: "Aadhaar must be 12 digits ❌"
      });
    }

    if (mobile && !/^[0-9]{10}$/.test(mobile)) {
      return res.status(400).json({
        message: "Mobile must be a 10 digit number ❌"
      });
    }

    // ✅ check existing user
    const existingUser = await User.findOne({ aadhaar });
    if (existingUser) {
      return res.status(400).json({
        message: "User already exists ❌"
      });
    }

    // ✅ hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // ✅ create user
    const newUser = new User({
      aadhaar,
      password: hashedPassword
    });

    await newUser.save();

    // ✅ create patient profile — Step 1 (Register) style customer intake
    const existingPatient = await Patient.findOne({
      aadhaar_id: aadhaar
    });

    if (!existingPatient) {
      // verified only if DigiLocker confirmed this Aadhaar AND these are the details that were checked
      const verified = isVerifiedFor(aadhaar, { name, dob });
      try {
        await createPatientWithNumber({
          name: name || "New Patient",
          aadhaar_id: aadhaar,
          mobile: mobile || "",
          email: email || "",
          address: address || "",
          dob: dob || "",
          digilockerVerified: verified,
          digilockerVerifiedAt: verified ? new Date() : null
        });
      } catch (err) {
        // don't leave a login behind with no patient profile: it would block signing up again
        await User.findByIdAndDelete(newUser._id);
        throw err;
      }
    }

    res.status(201).json({
      message: "Registered successfully ✅"
    });

  } catch (err) {
    console.error("❌ REGISTER ERROR:", err);
    res.status(500).json({
      message: err.message || "Server error ❌"
    });
  }
};

// ================= LOGIN =================
// Log in with either the 12-digit Aadhaar or the registration number (HM-xxxx-xxxx-xxxx), plus the
// password. The password is always required: a registration number is meant to be shared with
// doctors, so it is not a secret. An unknown account and a wrong password get the same answer, and
// repeated failures are slowed down per account and per client.
const LOGIN_FAILED = "Incorrect Aadhaar / registration number or password ❌";
const TOO_MANY_LOGINS = "Too many failed attempts ❌ — wait 15 minutes and try again";

exports.login = async (req, res) => {
  try {
    const { identifier, aadhaar, password } = req.body || {};
    const raw = String(identifier ?? aadhaar ?? "").trim();

    if (!raw || !password) {
      return res.status(400).json({ message: "All fields required ❌" });
    }

    // which patient this login names (if any)
    let aadhaarId = null;
    if (/^\d{12}$/.test(raw)) {
      aadhaarId = raw;
    } else {
      const number = normalizeRegistrationNumber(raw);
      if (number && isValidRegistrationNumber(number)) {
        const patient = await Patient.findOne({ registrationNumber: number });
        if (patient) aadhaarId = patient.aadhaar_id;
      }
    }

    const accountKey = `login:acct:${aadhaarId || raw.toUpperCase().replace(/[\s-]/g, "")}`;
    const ipKey = `login:ip:${req.ip}`;
    if (isLimited(accountKey, limits.loginFailuresPerAccount) || isLimited(ipKey, limits.loginFailuresPerIp)) {
      return res.status(429).json({ message: TOO_MANY_LOGINS });
    }

    const user = aadhaarId ? await User.findOne({ aadhaar: aadhaarId }) : null;
    const isMatch = user ? await bcrypt.compare(String(password), user.password) : false;

    if (!isMatch) {
      tooMany(accountKey, limits.loginFailuresPerAccount);
      tooMany(ipKey, limits.loginFailuresPerIp);
      return res.status(400).json({ message: LOGIN_FAILED });
    }

    const token = jwt.sign(
      {
        id: user._id,
        aadhaar: user.aadhaar,
        role: "patient"
      },
      JWT_SECRET,
      { expiresIn: "1d" }
    );

    res.json({
      message: "Login successful ✅",
      token,
      aadhaar: user.aadhaar
    });
  } catch (err) {
    console.error("🔥 LOGIN ERROR:", err);
    res.status(500).json({
      message: err.message || "Server error ❌"
    });
  }
};
