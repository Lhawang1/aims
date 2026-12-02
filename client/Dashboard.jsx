/**
 * AIMS Dashboard (React island).
 * Rendered to HTML on the server (src/ssr/Dashboard.js, built from this file) and hydrated in the browser
 * (public/dashboard.bundle.js). Same markup and CSS classes as the old views/dashboard.ejs.
 * Build both outputs with: npm run build:client
 */
import React, { useState, useRef, Component } from 'react';

const pad = (n) => String(n).padStart(2, '0');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Donut geometry: 2px surface gap between segments (dataviz spacer rule). */
function donut(byStage) {
  const R = 52, C = 2 * Math.PI * R, total = byStage.reduce((s, x) => s + x.count, 0);
  const shown = byStage.filter((s) => s.count);
  const gap = shown.length > 1 ? 2 : 0;
  let offset = 0;
  const segs = shown.map((s) => {
    const len = (s.count / total) * C;
    const seg = { ...s, dash: Math.max(len - gap, 0.5), offset };
    offset += len;
    return seg;
  });
  return { R, C, total, segs };
}

function Kpi({ k }) {
  const inner = (<>
    <span className="kpi-l">{k.label}</span>
    <span className="kpi-n">{pad(k.value)}</span>
    <span className="kpi-s">{k.sub}</span>
  </>);
  return k.href ? <a className="kpi" href={k.href}>{inner}</a> : <div className="kpi">{inner}</div>;
}

function InProcess({ d }) {
  return (
    <section className="card">
      <div className="card-head">
        <div><h2>Audits currently in process</h2><p className="card-sub">{plural(d.inProcessCount, 'active audit')}</p></div>
        <a className="link-sm" href="/notifications">View all</a>
      </div>
      {!d.inProcess.length ? (
        <div className="empty-inline">No audits are in fieldwork, analysis or awaiting responses for {d.fyLabel}.{d.viewer.isHead ? ' Generate an audit notification to start one.' : ''}</div>
      ) : (
        <div className="table-wrap plain"><table>
          <thead><tr><th>Audit / reference</th><th>Stage</th><th>Progress</th><th className="num">Due date</th></tr></thead>
          <tbody>
            {d.inProcess.map((p) => (
              <tr key={p.id}>
                <td><a className="row-title" href="/notifications">{p.title}</a><span className="row-sub">{p.ref} · {p.plant}</span></td>
                <td><span className={`badge ${p.pill}`}>{p.stage}</span></td>
                <td><span className="meter" role="img" aria-label={`${p.progress}% complete`}><span style={{ width: `${p.progress}%` }}></span></span><span className="meter-v">{p.progress}%</span></td>
                <td className="num nowrap">{p.due}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}

function ByStatus({ d }) {
  const { R, C, total, segs } = donut(d.byStage);
  return (
    <section className="card">
      <div className="card-head"><div><h2>Audits by status</h2><p className="card-sub">{plural(total, 'audit')} this cycle</p></div></div>
      <div className="donut-wrap">
        <svg className="donut" viewBox="0 0 140 140" role="img" aria-label={`Audits by status: ${d.byStage.map((s) => `${s.stage} ${s.count}`).join(', ')}`}>
          <circle cx="70" cy="70" r={R} fill="none" stroke="var(--line-soft)" strokeWidth="16" />
          {segs.map((s) => (
            <circle key={s.stage} className="seg" cx="70" cy="70" r={R} fill="none" stroke={s.color} strokeWidth="16"
              strokeDasharray={`${s.dash.toFixed(2)} ${(C - s.dash).toFixed(2)}`} strokeDashoffset={(-s.offset).toFixed(2)}
              transform="rotate(-90 70 70)"><title>{`${s.stage}: ${s.count} (${Math.round((s.count / total) * 100)}%)`}</title></circle>
          ))}
          <text x="70" y="68" textAnchor="middle" className="donut-n">{pad(total)}</text>
          <text x="70" y="86" textAnchor="middle" className="donut-l">audits</text>
        </svg>
        <ul className="legend">
          {d.byStage.map((s) => <li key={s.stage}><span className="dot" style={{ background: s.color }}></span><span>{s.stage}</span><b>{pad(s.count)}</b></li>)}
        </ul>
      </div>
    </section>
  );
}

function PacOverview({ d }) {
  return (
    <section className="card">
      <div className="card-head"><div><h2>PAC overview</h2><p className="card-sub">Potential audit comments</p></div>{!d.viewer.isPlantHead && <a className="link-sm" href="/pacs">Open PAC</a>}</div>
      <div className="big-n"><span>{pad(d.pac.total)}</span><small>total PAC</small></div>
      <div className="stackbar" role="img" aria-label={d.pac.parts.map((p) => `${p.label} ${p.count}`).join(', ')}>
        {d.pac.total > 0 && d.pac.parts.filter((p) => p.count).map((p) => <span key={p.label} style={{ flex: p.count, background: p.color }} title={`${p.label}: ${p.count}`}></span>)}
      </div>
      <ul className="legend rows">
        {d.pac.parts.map((p) => <li key={p.label}><span className="dot" style={{ background: p.color }}></span><span>{p.label}</span><b>{p.count}</b></li>)}
        {d.pac.closed > 0 && <li className="muted"><span className="dot hollow"></span><span>Closed as Verbal / Waived</span><b>{d.pac.closed}</b></li>}
      </ul>
    </section>
  );
}

function Responses({ d }) {
  return (
    <section className="card">
      <div className="card-head"><div><h2>Observation responses</h2><p className="card-sub">Submitted vs required</p></div></div>
      <ul className="bars">
        {d.responses.map((r) => {
          const pct = r.required ? Math.round((r.done / r.required) * 100) : 0;
          return (
            <li key={r.stage}>
              <div className="bars-top"><span>{r.label}</span><b>{r.done} / {r.required}</b></div>
              <span className={`meter wide ${r.stage === 'plant_head' ? 'amber' : ''}`} role="img" aria-label={`${r.label}: ${r.done} of ${r.required}`}><span style={{ width: `${pct}%` }}></span></span>
            </li>
          );
        })}
      </ul>
      <div className="overdue"><span>Overdue responses</span><b className={d.overdue ? 'bad' : ''}>{d.overdue}</b></div>
      <p className="hint">Overdue: past the report&apos;s response deadline, or 30 days after the observation was raised.</p>
    </section>
  );
}

function External({ d }) {
  const x = d.external;
  return (
    <section className="card">
      <div className="card-head"><div><h2>External audit</h2><p className="card-sub">RAA and statutory audits</p></div>{!d.viewer.isPlantHead && <a className="link-sm" href="/external">Open</a>}</div>
      <div className="tiles">
        <div><b>{pad(x.audits)}</b><span>Audits</span></div>
        <div><b>{pad(x.points)}</b><span>Points raised</span></div>
        <div><b>{pad(x.resolved)}</b><span>Resolved</span></div>
      </div>
      <div className="bars-top"><span>Resolution progress</span><b>{x.pct}%</b></div>
      <span className="meter wide blue" role="img" aria-label={`${x.pct}% resolved`}><span style={{ width: `${x.pct}%` }}></span></span>
      <div className="next-due">
        {x.next
          ? <><span>Next due: {x.next.label}</span><b className={x.next.overdue ? 'bad' : ''}>{x.next.date}{x.next.overdue ? ' · overdue' : ''}</b></>
          : <span className="muted">No open external audit points with a target date.</span>}
      </div>
    </section>
  );
}

export function Dashboard({ d, busy, error, onFy }) {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="sub">Overview of audits, PAC, observations and responses{d.plantName ? ` · ${d.plantName}` : ''}</p>
        </div>
        {/* Without JavaScript this is a normal GET form; with React the change is fetched in place. */}
        <form method="get" action="/" className="fy-picker" onSubmit={(e) => { e.preventDefault(); onFy && onFy(e.currentTarget.fy.value); }}>
          <label htmlFor="fy" className="visually-hidden">Financial year</label>
          <select id="fy" name="fy" value={d.fy} disabled={busy} onChange={(e) => onFy && onFy(e.target.value)}>
            {d.years.map((y) => <option key={y.y} value={y.y}>{y.label}</option>)}
          </select>
          <noscript><button className="btn sm secondary">Show</button></noscript>
        </form>
      </div>

      {error && <div className="flash error" role="alert">{error}</div>}

      <div aria-busy={busy ? 'true' : 'false'} style={busy ? { opacity: 0.6, transition: 'opacity .15s' } : undefined}>
        <section className="kpis" aria-label={`Key figures for ${d.fyLabel}`}>
          {d.kpis.map((k) => <Kpi key={k.label} k={k} />)}
        </section>
        <div className="dash-row dash-row-a">
          <InProcess d={d} />
          <ByStatus d={d} />
        </div>
        <div className="dash-row dash-row-b">
          <PacOverview d={d} />
          <Responses d={d} />
          <External d={d} />
        </div>
      </div>
    </>
  );
}

/** Stateful wrapper: changing the FY fetches /api/dashboard and keeps the URL in sync. */
export function App({ initial }) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const seq = useRef(0);

  async function onFy(fy) {
    const my = ++seq.current;
    setBusy(true); setError(null);
    try {
      const r = await fetch(`/api/dashboard?fy=${encodeURIComponent(fy)}`, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      if (r.status === 401) { window.location.href = `/login?next=${encodeURIComponent(`/?fy=${fy}`)}`; return; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const next = await r.json();
      if (my !== seq.current) return; // a newer request won
      setD(next);
      window.history.replaceState(null, '', `/?fy=${next.fy}`);
    } catch {
      if (my === seq.current) setError('Could not load the figures for that year. Check your connection and try again.');
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }
  return <Dashboard d={d} busy={busy} error={error} onFy={onFy} />;
}

/** Keeps the server-rendered page usable if something in the browser code breaks. */
export class Boundary extends Component {
  constructor(p) { super(p); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <div className="flash error" role="alert">The dashboard could not be displayed. Refresh the page; if it keeps happening, tell the system administrator.</div>;
    return this.props.children;
  }
}
