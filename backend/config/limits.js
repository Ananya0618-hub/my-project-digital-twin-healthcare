// Per-doctor limits that stop someone probing for patients. In memory (one server process).
module.exports = {
  // attempts to open a patient who hasn't approved this doctor (wrong/guessed numbers count too)
  deniedAccess: { windowMs: 10 * 60 * 1000, max: 30 },
  // new (or re-opened) access requests
  consentRequests: { windowMs: 60 * 60 * 1000, max: 15 },
  // starting a DigiLocker session (open to anyone, since it happens during sign-up): per client IP, and per Aadhaar number
  digilockerStartPerIp: { windowMs: 60 * 60 * 1000, max: 10 },
  digilockerStartPerAadhaar: { windowMs: 60 * 60 * 1000, max: 3 },
  // wrong passwords: per account, and per client IP (only failures count, so normal logins never lock)
  loginFailuresPerAccount: { windowMs: 15 * 60 * 1000, max: 8 },
  loginFailuresPerIp: { windowMs: 15 * 60 * 1000, max: 30 }
};
