import { useEffect, useState } from "react";
import { Activity, ArrowUp, ArrowDown, ArrowRight, Info, Loader2, Calculator } from "lucide-react";

// The digital twin view: a body map coloured by the latest lab results, a panel per organ with
// each test's latest value and trend, and values derived from published formulas.
// It's given a `load` function (an authenticated fetch of /api/digitaltwin/:aadhaar) so the
// same component works for the patient and for a doctor the patient has approved.

const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";

const STATUS_TEXT = {
  attention: "Needs attention",
  normal: "In range",
  unrated: "No range to compare",
  nodata: "No results yet"
};

const PILL = { high: "High", low: "Low", normal: "Normal", unrated: "Unrated" };

// ---------- body map ----------

// Organ shapes on a 240 × 480 body. Placed as seen from the front: the patient's left is the viewer's right.
const SHAPES = {
  thyroid: (
    <>
      <ellipse cx="113" cy="90" rx="6" ry="5" />
      <ellipse cx="127" cy="90" rx="6" ry="5" />
    </>
  ),
  heart: <path d="M136 130 c-5-9-21-6-19 6 c2 10 19 20 19 20 s17-10 19-20 c2-12-14-15-19-6z" />,
  liver: <path d="M76 170 q32-16 66-3 q-5 27-40 31 q-24 3-26-28z" />,
  metabolic: <ellipse cx="134" cy="208" rx="22" ry="7" transform="rotate(-12 134 208)" />,
  kidney: (
    <>
      <ellipse cx="98" cy="238" rx="9" ry="15" />
      <ellipse cx="142" cy="238" rx="9" ry="15" />
    </>
  ),
  blood: <path d="M40 236 c0 0 -11 14 -11 21 a11 11 0 0 0 22 0 c0-7-11-21-11-21z" />
};

// Where to draw the small marker that repeats the status as a symbol, so colour isn't the only cue.
const MARKER_AT = {
  thyroid: [139, 82],
  heart: [158, 128],
  liver: [70, 164],
  metabolic: [160, 200],
  kidney: [156, 222],
  blood: [54, 232]
};
const MARKER_SYMBOL = { attention: "!", unrated: "?" };

function BodyMap({ organs, selected, onSelect }) {
  const byId = Object.fromEntries(organs.map((o) => [o.id, o]));
  return (
    <svg className="body-map" viewBox="0 0 240 480" role="group" aria-label="Body map of organ systems">
      <g className="body-outline" aria-hidden="true">
        <circle cx="120" cy="46" r="30" />
        <rect x="108" y="72" width="24" height="24" rx="6" />
        <rect x="62" y="94" width="116" height="196" rx="42" />
        <rect x="32" y="102" width="26" height="150" rx="13" transform="rotate(8 45 102)" />
        <rect x="182" y="102" width="26" height="150" rx="13" transform="rotate(-8 195 102)" />
        <rect x="78" y="282" width="36" height="180" rx="16" />
        <rect x="126" y="282" width="36" height="180" rx="16" />
      </g>

      {Object.keys(SHAPES).map((id) => {
        const o = byId[id];
        if (!o) return null;
        const label = `${o.name}: ${STATUS_TEXT[o.status]}${o.attentionCount ? `, ${o.attentionCount} out of range` : ""}`;
        const select = () => onSelect(id);
        return (
          <g
            key={id}
            className={`organ tw-${o.status}${selected === id ? " is-selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={label}
            aria-pressed={selected === id}
            onClick={select}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                select();
              }
            }}
          >
            <title>{label}</title>
            {SHAPES[id]}
            {MARKER_SYMBOL[o.status] && (
              <g className="organ-marker" aria-hidden="true">
                <circle cx={MARKER_AT[id][0]} cy={MARKER_AT[id][1]} r="8" />
                <text x={MARKER_AT[id][0]} y={MARKER_AT[id][1] + 4} textAnchor="middle">
                  {MARKER_SYMBOL[o.status]}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ---------- per-test sparkline ----------

function Sparkline({ history, refLow, refHigh }) {
  const pts = history.filter((p) => typeof p.value === "number");
  if (pts.length < 2) return <span className="spark-empty">—</span>;

  const W = 120, H = 34, PAD = 4;
  const values = pts.map((p) => p.value);
  const bounds = [...values, ...(typeof refLow === "number" ? [refLow] : []), ...(typeof refHigh === "number" ? [refHigh] : [])];
  let min = Math.min(...bounds);
  let max = Math.max(...bounds);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const x = (i) => PAD + (i * (W - PAD * 2)) / (pts.length - 1);
  const y = (v) => H - PAD - ((v - min) * (H - PAD * 2)) / (max - min);
  const bandTop = y(typeof refHigh === "number" ? refHigh : max);
  const bandBottom = y(typeof refLow === "number" ? refLow : min);
  const hasBand = typeof refLow === "number" || typeof refHigh === "number";
  const last = pts[pts.length - 1];

  return (
    <svg className="sparkline" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`${pts.length} results, from ${values[0]} to ${values[values.length - 1]}`}>
      {hasBand && <rect className="spark-band" x={PAD} y={bandTop} width={W - PAD * 2} height={Math.max(1, bandBottom - bandTop)} />}
      <polyline className="spark-line" points={pts.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} />
      <circle className={`spark-dot dot-${last.status}`} cx={x(pts.length - 1)} cy={y(last.value)} r="3.2" />
    </svg>
  );
}

const TREND = {
  up: { Icon: ArrowUp, text: "Up since last result" },
  down: { Icon: ArrowDown, text: "Down since last result" },
  steady: { Icon: ArrowRight, text: "Steady since last result" }
};

function TestRow({ t }) {
  const trend = TREND[t.trend];
  return (
    <div className="twin-test">
      <div className="twin-test-main">
        <p className="twin-test-name">{t.testName}</p>
        <p className="twin-test-meta">
          {fmtDate(t.latest.date)}
          {t.latest.referenceRange ? ` · range ${t.latest.referenceRange}` : " · no reference range"}
          {t.history.length > 1 ? ` · ${t.history.length} results` : ""}
        </p>
      </div>
      <div className="twin-test-value">
        <span className="twin-value">
          {t.latest.resultValue}
          {t.unit ? <small> {t.unit}</small> : null}
        </span>
        <span className={`status-badge status-${t.latest.status}`}>{PILL[t.latest.status] || t.latest.status}</span>
      </div>
      <div className="twin-test-trend">
        <Sparkline history={t.history} refLow={t.latest.refLow} refHigh={t.latest.refHigh} />
        {trend && (
          <span className="trend-tag" title={trend.text}>
            <trend.Icon size={13} aria-hidden="true" />
            <span className="sr-only">{trend.text}</span>
          </span>
        )}
      </div>
    </div>
  );
}

// ---------- derived values ----------

function DerivedTile({ d, onAddMeasurements }) {
  return (
    <div className={`derived-tile${d.available ? "" : " is-missing"}`}>
      <p className="derived-name">{d.name}</p>
      {d.available ? (
        <>
          <p className="derived-value">
            {d.value} <small>{d.unit}</small>
          </p>
          <p className="derived-category">
            {d.id === "egfr" ? `${d.category.code} · ${d.category.label}` : d.category.label}
          </p>
          <p className="derived-inputs">
            {d.id === "egfr"
              ? `From creatinine ${d.inputs.creatinine} (${fmtDate(d.inputs.creatinineDate)}), age ${d.inputs.age}, ${d.inputs.sex}`
              : `From height ${d.inputs.heightCm} cm and weight ${d.inputs.weightKg} kg${d.inputs.measuredAt ? ` (updated ${fmtDate(d.inputs.measuredAt)})` : ""}`}
          </p>
        </>
      ) : d.notApplicable ? (
        <p className="derived-missing">{d.notApplicable}</p>
      ) : (
        <>
          <p className="derived-missing">Needs {d.missing.join(", ")}.</p>
          {onAddMeasurements && d.missing.some((m) => /My Account/.test(m)) && (
            <button className="btn btn-outline btn-sm" onClick={onAddMeasurements}>
              Add in My Account
            </button>
          )}
        </>
      )}
      <p className="derived-formula">Formula: {d.formula}</p>
      {d.note && d.available && <p className="derived-note">{d.note}</p>}
      <ul className="derived-cites">
        {d.citations.map((c) => (
          <li key={c.url}>
            <a href={c.url} target="_blank" rel="noreferrer">
              {c.text}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- the view ----------

export default function DigitalTwin({ load, refreshKey, onAddMeasurements, title = "Digital Twin" }) {
  const [twin, setTwin] = useState(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setError("");
    load()
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "Couldn't load the digital twin");
        return data;
      })
      .then((data) => {
        if (!cancelled) setTwin(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
    // `load` is a new function on every render; refreshKey is what says the data changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const heading = (
    <h3 className="card-heading">
      <Activity size={17} color="var(--blue-600)" />
      {title}
    </h3>
  );

  if (error) {
    return (
      <div className="card">
        {heading}
        <div className="empty-state">{error}</div>
      </div>
    );
  }
  if (!twin) {
    return (
      <div className="card">
        {heading}
        <div className="empty-state">
          <Loader2 size={16} className="spin" /> Building the twin…
        </div>
      </div>
    );
  }

  const withData = twin.organs.filter((o) => o.status !== "nodata");
  const defaultOrgan = (twin.organs.find((o) => o.status === "attention") || withData[0] || twin.organs[0]).id;
  const activeId = selected || defaultOrgan;
  const active = twin.organs.find((o) => o.id === activeId);

  return (
    <>
      <div className="card">
        {heading}
        {withData.length === 0 && twin.otherTests.length === 0 && (
          <p className="twin-hint">
            Add lab results (or upload a lab report) and the organs light up with what they show.
          </p>
        )}

        <div className="twin-layout">
          <div className="twin-body">
            <BodyMap organs={twin.organs} selected={activeId} onSelect={setSelected} />
            <ul className="twin-legend" aria-label="Legend">
              <li><span className="legend-swatch tw-attention" /> Needs attention (!)</li>
              <li><span className="legend-swatch tw-normal" /> In range</li>
              <li><span className="legend-swatch tw-unrated" /> No range to compare (?)</li>
              <li><span className="legend-swatch tw-nodata" /> No results yet</li>
            </ul>
          </div>

          <div className="twin-side">
            <div className="organ-list" role="group" aria-label="Organ systems">
              {twin.organs.map((o) => (
                <button
                  key={o.id}
                  className={`organ-chip tw-${o.status}${o.id === activeId ? " is-active" : ""}`}
                  onClick={() => setSelected(o.id)}
                  aria-pressed={o.id === activeId}
                >
                  <span className="organ-chip-dot" aria-hidden="true" />
                  <span className="organ-chip-name">{o.name}</span>
                  <span className="organ-chip-status">
                    {STATUS_TEXT[o.status]}
                    {o.attentionCount ? ` · ${o.attentionCount}` : ""}
                  </span>
                </button>
              ))}
            </div>

            <div className="organ-panel">
              <div className="organ-panel-head">
                <h4>{active.name}</h4>
                <span className={`organ-status-text tw-${active.status}`}>
                  {STATUS_TEXT[active.status]}
                  {active.lastUpdated ? ` · last result ${fmtDate(active.lastUpdated)}` : ""}
                </span>
              </div>
              {active.tests.length === 0 ? (
                <div className="empty-state">No {active.name.toLowerCase()} results in the record yet.</div>
              ) : (
                active.tests.map((t) => <TestRow key={t.testName} t={t} />)
              )}
              {active.status === "unrated" && (
                <p className="twin-hint">
                  These results came without a reference range, so they can't be marked high or low.
                </p>
              )}
            </div>
          </div>
        </div>

        {twin.otherTests.length > 0 && (
          <details className="twin-other">
            <summary>Other tests ({twin.otherTests.length}) — not linked to one organ</summary>
            {twin.otherTests.map((t) => <TestRow key={t.testName} t={t} />)}
          </details>
        )}
      </div>

      <div className="card">
        <h3 className="card-heading">
          <Calculator size={17} color="var(--blue-600)" />
          Derived values
        </h3>
        <div className="derived-grid">
          {twin.derived.map((d) => (
            <DerivedTile key={d.id} d={d} onAddMeasurements={onAddMeasurements} />
          ))}
        </div>
        <p className="twin-disclaimer">
          <Info size={14} aria-hidden="true" /> {twin.disclaimer}
        </p>
      </div>
    </>
  );
}
