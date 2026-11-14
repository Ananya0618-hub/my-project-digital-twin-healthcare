// Consent approvals can expire. An approved consent whose expiresAt has passed is treated as
// "expired": it no longer opens the record, and the doctor has to ask again (or the patient renews it).
// expiresAt = null means "no end date" (approvals made before expiry existed keep working).
const DAY = 24 * 60 * 60 * 1000;

// how long an approval lasts, in days, as the patient chooses it
const APPROVAL_DAYS = [7, 30, 90, 180, 365];
const DEFAULT_APPROVAL_DAYS = 90;

const time = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

function isExpired(consent, now = Date.now()) {
  return !!(consent && consent.status === "approved" && consent.expiresAt && time(consent.expiresAt) <= now);
}

// the only state that opens a patient's record to a doctor
function isActive(consent, now = Date.now()) {
  return !!(consent && consent.status === "approved" && !isExpired(consent, now));
}

// what to show people: the stored status, except an approval past its end date reads "expired"
function effectiveStatus(consent, now = Date.now()) {
  if (!consent) return "none";
  return isExpired(consent, now) ? "expired" : consent.status;
}

const expiryFrom = (days, now = Date.now()) => new Date(now + days * DAY);

module.exports = { APPROVAL_DAYS, DEFAULT_APPROVAL_DAYS, DAY, isExpired, isActive, effectiveStatus, expiryFrom };
