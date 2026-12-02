// GENERATED from client/Dashboard.jsx by `npm run build:client`. Do not edit by hand.
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// client/Dashboard.jsx
var Dashboard_exports = {};
__export(Dashboard_exports, {
  App: () => App,
  Boundary: () => Boundary,
  Dashboard: () => Dashboard
});
module.exports = __toCommonJS(Dashboard_exports);
var import_react = __toESM(require("react"));
var import_jsx_runtime = require("react/jsx-runtime");
var pad = (n) => String(n).padStart(2, "0");
var plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function donut(byStage) {
  const R = 52, C = 2 * Math.PI * R, total = byStage.reduce((s, x) => s + x.count, 0);
  const shown = byStage.filter((s) => s.count);
  const gap = shown.length > 1 ? 2 : 0;
  let offset = 0;
  const segs = shown.map((s) => {
    const len = s.count / total * C;
    const seg = { ...s, dash: Math.max(len - gap, 0.5), offset };
    offset += len;
    return seg;
  });
  return { R, C, total, segs };
}
function Kpi({ k }) {
  const inner = /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "kpi-l", children: k.label }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "kpi-n", children: pad(k.value) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "kpi-s", children: k.sub })
  ] });
  return k.href ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", { className: "kpi", href: k.href, children: inner }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "kpi", children: inner });
}
function InProcess({ d }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "card", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "card-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: "Audits currently in process" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "card-sub", children: plural(d.inProcessCount, "active audit") })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", { className: "link-sm", href: "/notifications", children: "View all" })
    ] }),
    !d.inProcess.length ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "empty-inline", children: [
      "No audits are in fieldwork, analysis or awaiting responses for ",
      d.fyLabel,
      ".",
      d.viewer.isHead ? " Generate an audit notification to start one." : ""
    ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "table-wrap plain", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "Audit / reference" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "Stage" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "Progress" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { className: "num", children: "Due date" })
      ] }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: d.inProcess.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", { className: "row-title", href: "/notifications", children: p.title }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "row-sub", children: [
            p.ref,
            " \xB7 ",
            p.plant
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `badge ${p.pill}`, children: p.stage }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "meter", role: "img", "aria-label": `${p.progress}% complete`, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { width: `${p.progress}%` } }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "meter-v", children: [
            p.progress,
            "%"
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { className: "num nowrap", children: p.due })
      ] }, p.id)) })
    ] }) })
  ] });
}
function ByStatus({ d }) {
  const { R, C, total, segs } = donut(d.byStage);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "card", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "card-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: "Audits by status" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "card-sub", children: [
        plural(total, "audit"),
        " this cycle"
      ] })
    ] }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "donut-wrap", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { className: "donut", viewBox: "0 0 140 140", role: "img", "aria-label": `Audits by status: ${d.byStage.map((s) => `${s.stage} ${s.count}`).join(", ")}`, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "70", cy: "70", r: R, fill: "none", stroke: "var(--line-soft)", strokeWidth: "16" }),
        segs.map((s) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "circle",
          {
            className: "seg",
            cx: "70",
            cy: "70",
            r: R,
            fill: "none",
            stroke: s.color,
            strokeWidth: "16",
            strokeDasharray: `${s.dash.toFixed(2)} ${(C - s.dash).toFixed(2)}`,
            strokeDashoffset: (-s.offset).toFixed(2),
            transform: "rotate(-90 70 70)",
            children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("title", { children: `${s.stage}: ${s.count} (${Math.round(s.count / total * 100)}%)` })
          },
          s.stage
        )),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { x: "70", y: "68", textAnchor: "middle", className: "donut-n", children: pad(total) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { x: "70", y: "86", textAnchor: "middle", className: "donut-l", children: "audits" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "legend", children: d.byStage.map((s) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dot", style: { background: s.color } }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: s.stage }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: pad(s.count) })
      ] }, s.stage)) })
    ] })
  ] });
}
function PacOverview({ d }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "card", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "card-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: "PAC overview" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "card-sub", children: "Potential audit comments" })
      ] }),
      !d.viewer.isPlantHead && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", { className: "link-sm", href: "/pacs", children: "Open PAC" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "big-n", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: pad(d.pac.total) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: "total PAC" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "stackbar", role: "img", "aria-label": d.pac.parts.map((p) => `${p.label} ${p.count}`).join(", "), children: d.pac.total > 0 && d.pac.parts.filter((p) => p.count).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { flex: p.count, background: p.color }, title: `${p.label}: ${p.count}` }, p.label)) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("ul", { className: "legend rows", children: [
      d.pac.parts.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dot", style: { background: p.color } }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: p.label }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: p.count })
      ] }, p.label)),
      d.pac.closed > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "muted", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dot hollow" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Closed as Verbal / Waived" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: d.pac.closed })
      ] })
    ] })
  ] });
}
function Responses({ d }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "card", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "card-head", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: "Observation responses" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "card-sub", children: "Submitted vs required" })
    ] }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "bars", children: d.responses.map((r) => {
      const pct = r.required ? Math.round(r.done / r.required * 100) : 0;
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "bars-top", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: r.label }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            r.done,
            " / ",
            r.required
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `meter wide ${r.stage === "plant_head" ? "amber" : ""}`, role: "img", "aria-label": `${r.label}: ${r.done} of ${r.required}`, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { width: `${pct}%` } }) })
      ] }, r.stage);
    }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "overdue", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Overdue responses" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { className: d.overdue ? "bad" : "", children: d.overdue })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "hint", children: "Overdue: past the report's response deadline, or 30 days after the observation was raised." })
  ] });
}
function External({ d }) {
  const x = d.external;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "card", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "card-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: "External audit" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "card-sub", children: "RAA and statutory audits" })
      ] }),
      !d.viewer.isPlantHead && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", { className: "link-sm", href: "/external", children: "Open" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "tiles", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: pad(x.audits) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Audits" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: pad(x.points) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Points raised" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: pad(x.resolved) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Resolved" })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "bars-top", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Resolution progress" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
        x.pct,
        "%"
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "meter wide blue", role: "img", "aria-label": `${x.pct}% resolved`, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { width: `${x.pct}%` } }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "next-due", children: x.next ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
        "Next due: ",
        x.next.label
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { className: x.next.overdue ? "bad" : "", children: [
        x.next.date,
        x.next.overdue ? " \xB7 overdue" : ""
      ] })
    ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "muted", children: "No open external audit points with a target date." }) })
  ] });
}
function Dashboard({ d, busy, error, onFy }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "page-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { children: "Dashboard" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "sub", children: [
          "Overview of audits, PAC, observations and responses",
          d.plantName ? ` \xB7 ${d.plantName}` : ""
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", { method: "get", action: "/", className: "fy-picker", onSubmit: (e) => {
        e.preventDefault();
        onFy && onFy(e.currentTarget.fy.value);
      }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: "fy", className: "visually-hidden", children: "Financial year" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { id: "fy", name: "fy", value: d.fy, disabled: busy, onChange: (e) => onFy && onFy(e.target.value), children: d.years.map((y) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: y.y, children: y.label }, y.y)) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("noscript", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "btn sm secondary", children: "Show" }) })
      ] })
    ] }),
    error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "flash error", role: "alert", children: error }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { "aria-busy": busy ? "true" : "false", style: busy ? { opacity: 0.6, transition: "opacity .15s" } : void 0, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("section", { className: "kpis", "aria-label": `Key figures for ${d.fyLabel}`, children: d.kpis.map((k) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Kpi, { k }, k.label)) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dash-row dash-row-a", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(InProcess, { d }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ByStatus, { d })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dash-row dash-row-b", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(PacOverview, { d }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Responses, { d }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(External, { d })
      ] })
    ] })
  ] });
}
function App({ initial }) {
  const [d, setD] = (0, import_react.useState)(initial);
  const [busy, setBusy] = (0, import_react.useState)(false);
  const [error, setError] = (0, import_react.useState)(null);
  const seq = (0, import_react.useRef)(0);
  async function onFy(fy) {
    const my = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/dashboard?fy=${encodeURIComponent(fy)}`, { headers: { accept: "application/json" }, credentials: "same-origin" });
      if (r.status === 401) {
        window.location.href = `/login?next=${encodeURIComponent(`/?fy=${fy}`)}`;
        return;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const next = await r.json();
      if (my !== seq.current) return;
      setD(next);
      window.history.replaceState(null, "", `/?fy=${next.fy}`);
    } catch {
      if (my === seq.current) setError("Could not load the figures for that year. Check your connection and try again.");
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Dashboard, { d, busy, error, onFy });
}
var Boundary = class extends import_react.Component {
  constructor(p) {
    super(p);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "flash error", role: "alert", children: "The dashboard could not be displayed. Refresh the page; if it keeps happening, tell the system administrator." });
    return this.props.children;
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  App,
  Boundary,
  Dashboard
});
