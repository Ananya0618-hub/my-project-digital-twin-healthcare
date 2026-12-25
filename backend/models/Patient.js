const mongoose = require("mongoose");
const { isValid: isValidRegistrationNumber } = require("../utils/registrationNumber");

// Mirrors "Step 1 — Register" from the KYC Accelerator's wizard:
// capture full customer/patient details up front instead of just a name.
const patientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    aadhaar_id: { type: String, required: true, unique: true },
    // Issued once at registration, never changes (immutable), never reissued. Sparse so patients created
    // before this existed can sit without one until the backfill script gives them theirs.
    registrationNumber: {
      type: String,
      unique: true,
      sparse: true,
      immutable: true,
      validate: { validator: isValidRegistrationNumber, message: "Not a valid registration number" }
    },
    mobile: { type: String },
    email: { type: String },
    address: { type: String },
    dob: { type: String }, // stored as DD/MM/YYYY string to keep the form simple
    // Body measurements for the digital twin's derived values (eGFR needs sex; BMI needs height and weight).
    // Entered by the patient; empty until they add them.
    sex: { type: String, enum: ["", "female", "male"], default: "" },
    heightCm: { type: Number, default: null, min: 50, max: 250 },
    weightKg: { type: Number, default: null, min: 2, max: 400 },
    measurementsUpdatedAt: { type: Date, default: null },
    digilockerVerified: { type: Boolean, default: false },
    digilockerVerifiedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Patient", patientSchema);
