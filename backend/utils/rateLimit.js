const buckets = new Map();

// Records one hit for `key` and says whether it is now over the limit (true = refuse).
// Old hits fall out of the window as time passes.
function tooMany(key, { windowMs, max }) {
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(now);
  buckets.set(key, recent);
  return false;
}

// Says whether `key` is already at its limit, without recording a hit (for "count failures only" limits).
function isLimited(key, { windowMs, max }) {
  const now = Date.now();
  return (buckets.get(key) || []).filter((t) => now - t < windowMs).length >= max;
}

// for tests only
const _reset = () => buckets.clear();

module.exports = { tooMany, isLimited, _reset };
