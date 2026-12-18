import { useEffect, useMemo, useRef, useState } from "react";
import "./App.css";

const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:3000").replace(/\/$/, "");
const LIVE_TENANT = import.meta.env.VITE_LIVE_TENANT_ID || "demo-tenant";
const DEFAULT_MODE = import.meta.env.VITE_DEMO_MODE === "false" ? "live" : "demo";
const SERVICES = ["payment-service", "auth-service", "inventory-service", "notification-service", "api-gateway"];
const SERVICE_INFO = {
  "payment-service": ["Payments", "PY"],
  "auth-service": ["Authentication", "AU"],
  "inventory-service": ["Inventory", "IN"],
  "notification-service": ["Notifications", "NT"],
  "api-gateway": ["API gateway", "GW"],
};
const LEVELS = ["info", "warn", "error"];
const emptySnapshot = { logs: [], incidents: [], total: null, history: [], services: [], sampledAt: null };
const fmt = n => n == null ? "—" : Number(n).toLocaleString();
const latency = log => typeof log?.meta?.latencyMs === "number" ? log.meta.latencyMs : null;
const time = date => date ? new Date(date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
const dateTime = date => date ? new Date(date).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
const average = logs => {
  const values = logs.map(latency).filter(value => value != null);
  return values.length ? Math.round(values.reduce((a,b) => a+b, 0) / values.length) : null;
};
function latestByService(logs) {
  return logs.reduce((map, log) => {
    if (!map[log.agentname] || new Date(log.createdAt) > new Date(map[log.agentname].createdAt)) map[log.agentname] = log;
    return map;
  }, Object.create(null));
}
function initialMode() {
  try {
    const saved = sessionStorage.getItem("helix-mode");
    return ["demo", "live"].includes(saved) ? saved : DEFAULT_MODE;
  } catch { return DEFAULT_MODE; }
}
async function getJson(path, signal) {
  const res = await fetch(API_URL + path, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`Request failed (HTTP ${res.status})`);
  return res.json();
}

function App() {
  const [mode, setMode] = useState(initialMode);
  const [paused, setPaused] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const lastRefreshRequest = useRef(0);
  const [snapshot, setSnapshot] = useState(emptySnapshot);
  const [error, setError] = useState("");
  const [incidentError, setIncidentError] = useState("");
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [service, setService] = useState("all");
  const [page, setPage] = useState("overview");
  const [updated, setUpdated] = useState(null);
  const [pending, setPending] = useState(true);
  const [intervalSeconds, setIntervalSeconds] = useState(5);
  const [pageIndex, setPageIndex] = useState(1);
  const [selectedLog, setSelectedLog] = useState(null);

  function changeMode(nextMode) {
    if (nextMode === mode) return;
    try { sessionStorage.setItem("helix-mode", nextMode); } catch { /* optional */ }
    setSnapshot(emptySnapshot);
    setError("");
    setIncidentError("");
    setUpdated(null);
    setPending(true);
    setQuery("");
    setLevel("all");
    setService("all");
    setPageIndex(1);
    setSelectedLog(null);
    setMode(nextMode);
    setPaused(false);
  }

  useEffect(() => {
    if (paused && refresh === lastRefreshRequest.current) return;
    lastRefreshRequest.current = refresh;
    let stopped = false;
    let timer;
    let controller;
    async function load() {
      controller = new AbortController();
      const signal = controller.signal;
      const timeout = setTimeout(() => controller.abort(), 90000);
      try {
        const data = await getJson(mode === "demo" ? "/api/demo/logs" : `/api/logs?limit=50&tenantId=${encodeURIComponent(LIVE_TENANT)}`, signal);
        if (!Array.isArray(data.logs)) throw new Error("The API did not return a logs array.");
        if (stopped) return;
        const received = new Date().toISOString();
        const logs = data.logs;
        setSnapshot(previous => {
          const rollup = {
            date: received,
            avg: average(logs),
            counts: LEVELS.map(l => logs.filter(log => log.level === l).length),
          };
          const previousFeed = mode === "demo" ? previous.feed || [] : [];
          // Keep a small rolling view of playback events, not new database records.
          const feed = mode === "demo" ? [
            ...logs.map((log, i) => ({ ...log, playbackKey: `${received}-${i}` })),
            ...previousFeed
          ].slice(0, 50) : logs;
          return {
            ...previous,
            logs,
            feed,
            total: data.poolSize ?? data.total ?? logs.length,
            services: mode === "demo" ? (data.services || SERVICES) : [...new Set(logs.map(log => log.agentname))],
            sampledAt: data.sampledAt || received,
            history: [...previous.history, rollup].slice(-12),
          };
        });
        setUpdated(received);
        setError("");
        setPending(false);
        // Real incident records are separate from demonstration log samples.
        if (mode === "live") {
          try {
            const incidents = await getJson(`/api/incidents?tenantId=${encodeURIComponent(LIVE_TENANT)}`, signal);
            if (!stopped) {
              setSnapshot(previous => ({ ...previous, incidents: Array.isArray(incidents) ? incidents : [] }));
              setIncidentError("");
            }
          } catch (err) {
            if (!stopped) setIncidentError(err.message);
          }
        }
      } catch (err) {
        if (!stopped) {
          setError(err.name === "AbortError" ? "The backend took too long to respond. Try refreshing." : err.message);
          setPending(false);
        }
      } finally {
        clearTimeout(timeout);
        if (!stopped && !paused) timer = setTimeout(load, intervalSeconds * 1000);
      }
    }
    // Pausing stops scheduling; pressing Refresh while paused requests one snapshot.
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [mode, paused, refresh, intervalSeconds]);

  useEffect(() => {
    if (!selectedLog) return;
    const closeOnEscape = event => { if (event.key === "Escape") setSelectedLog(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selectedLog]);

  const isDemo = mode === "demo";
  const latest = useMemo(() => latestByService(snapshot.logs), [snapshot.logs]);
  const cards = (isDemo ? SERVICES : snapshot.services).slice(0, 5);
  const displayedLogs = snapshot.feed || [];
  const filtered = displayedLogs.filter(log => {
    const needle = query.toLowerCase().trim();
    return (level === "all" || log.level === level) &&
      (service === "all" || log.agentname === service) &&
      (!needle || `${log.agentname} ${log.message} ${log.level} ${log.meta?.statusCode || ""}`.toLowerCase().includes(needle));
  });
  const perPage = 10;
  const lastPage = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(pageIndex, lastPage);
  const shown = filtered.slice((currentPage-1)*perPage, currentPage*perPage);
  const sampledErrors = snapshot.logs.filter(log => log.level === "error").length;
  const sampledWarnings = snapshot.logs.filter(log => log.level === "warn").length;
  const meanLatency = average(snapshot.logs);
  const loading = pending && !updated;
  const status = error ? (updated ? "Connection interrupted" : "API unavailable") : loading ? "Connecting…" : paused ? "Paused" : "Connected";
  function navigate(next) {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const resetPage = setter => event => { setter(event.target.value); setPageIndex(1); };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><i/><i/><i/></span><div>helix<span>AI</span><small>Observability</small></div></div>
        <div className="workspace"><span className="workspace-mark">H</span><div>Helix infrastructure<small>{isDemo ? "Demo workspace" : "API workspace"}</small></div></div>
        <nav aria-label="Main navigation">
          <div className="nav-label">MONITORING</div>
          {[
            ["overview", "◫", "Overview"],
            ["logs", "≡", "Log explorer"],
            ["incidents", "◇", "Incidents"],
            ["settings", "⚙", "Settings"],
          ].map(([id, symbol, label]) => (
            <button key={id} className={page === id ? "nav-item selected" : "nav-item"} onClick={() => navigate(id)} aria-current={page === id ? "page" : undefined}><span className="nav-symbol" aria-hidden="true">{symbol}</span>{label}</button>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="side-status"><span className={`dot ${error ? "failed" : loading || paused ? "muted" : "good"}`}/>{status}</div><small>Data source: {isDemo ? "Demo collection" : "REST API"}</small></div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">Monitoring <span>/</span> {({overview:"Overview",logs:"Log explorer",incidents:"Incidents",settings:"Settings"})[page]}</div>
          <div className="header-controls">
            <div className="mode-switch" aria-label="Data mode">
              <button onClick={() => changeMode("demo")} className={isDemo ? "active" : ""} aria-pressed={isDemo}>Demo</button>
              <button onClick={() => changeMode("live")} className={!isDemo ? "active" : ""} aria-pressed={!isDemo}>API</button>
            </div>
            <span className={`connection ${error ? "disconnected" : ""}`}><span className={`dot ${error ? "failed" : paused || loading ? "muted" : "good"}`}/>{status}</span>
          </div>
        </header>
        <div className="content">
          <div className="page-heading"><div><h1>{({overview:"Infrastructure overview", logs:"Log explorer", incidents:"Incidents", settings:"Monitoring settings"})[page]}</h1><p>{isDemo ? "Replaying a fixed collection of synthetic service logs." : `Polling stored API logs for ${LIVE_TENANT}.`}</p></div>
            <div className="actions"><button className="button" onClick={() => setPaused(value => !value)} aria-pressed={paused}>{paused ? "▶ Resume" : "Ⅱ Pause"}</button><button className="button primary" onClick={() => { setRefresh(value => value + 1); }}><span aria-hidden="true">↻</span> Refresh</button></div>
          </div>
          <div className="data-banner"><span className={isDemo ? "pill demo" : "pill api"}>{isDemo ? "DEMO MODE" : "API MODE"}</span><span>{isDemo ? "4,000 seeded logs • 5 services • original event timestamps" : "Stored logs • polling, not a WebSocket stream"}</span><span className="last-update">Last refresh {time(updated)} · {paused ? "Paused" : `${intervalSeconds}s interval`}</span></div>
          {loading && <div className="notice" role="status"><span className="spinner"/> Connecting to the backend. Initial demo setup or a cold start may take a moment.</div>}
          {error && <div className="notice error" role="alert"><strong>{error}</strong><span>{updated ? "Showing the last successful snapshot." : "Check the API URL, Render deployment, and CORS settings."}</span><button className="button" onClick={() => setRefresh(value => value + 1)}>Retry</button></div>}

          {page === "overview" && <>
            <section className="metrics" aria-label="Monitoring metrics">
              <Metric title={isDemo ? "Demo log pool" : "Stored logs"} value={fmt(snapshot.total)} detail={isDemo ? "Fixed collection" : "Matching API records"} symbol="▤" />
              <Metric title="Services observed" value={updated ? fmt(snapshot.services.length) : "—"} detail={isDemo ? "5 monitored services" : "In latest API page"} symbol="◫" />
              <Metric title="Errors / warnings" value={updated ? `${sampledErrors} / ${sampledWarnings}` : "—"} detail={isDemo ? "Current 5-log sample" : "Latest returned page"} symbol="◇" tone="warning" />
              <Metric title="Mean latency" value={meanLatency == null ? "—" : fmt(meanLatency)} unit={meanLatency == null ? "" : "ms"} detail={isDemo ? "Current 5-log sample" : "Latest returned page"} symbol="⌁" />
            </section>

            <section className="service-section">
              <div className="section-heading"><div><h2>Service activity</h2><p>{isDemo ? "One sampled event per service, each rotation" : "Latest observed event per service (up to five)"}</p></div><span className="small-label">{cards.length} services</span></div>
              <div className="service-grid">
                {cards.map(name => <ServiceCard key={name} name={name} log={latest[name]} onClick={() => { setService(name); setPageIndex(1); navigate("logs"); }}/>)}
                {!cards.length && <div className="empty">No services have been observed yet.</div>}
              </div>
            </section>
            <section className="charts">
              <LatencyChart history={snapshot.history} isDemo={isDemo}/>
              <SeverityChart logs={snapshot.logs} isDemo={isDemo}/>
            </section>
          </>}

          {(page === "overview" || page === "logs") && <section className="panel log-panel">
            <div className="section-heading table-heading"><div><h2>{isDemo ? "Playback log stream" : "Recent application logs"}</h2><p>{isDemo ? "Last 50 replayed events · source timestamps preserved" : "Latest 50 stored API records"}</p></div><span className="small-label">{filtered.length} events</span></div>
            <div className="filters">
              <label className="search"><span aria-hidden="true">⌕</span><input aria-label="Search logs" placeholder="Search message or service…" value={query} onChange={resetPage(setQuery)}/></label>
              <select aria-label="Filter by severity" value={level} onChange={resetPage(setLevel)}><option value="all">All levels</option>{LEVELS.map(l => <option value={l} key={l}>{l.toUpperCase()}</option>)}</select>
              <select aria-label="Filter by service" value={service} onChange={resetPage(setService)}><option value="all">All services</option>{[...new Set([...cards, ...snapshot.services, ...displayedLogs.map(l => l.agentname)])].map(s => <option value={s} key={s}>{s}</option>)}</select>
              {(query || level !== "all" || service !== "all") && <button className="button" onClick={() => { setQuery(""); setLevel("all"); setService("all"); setPageIndex(1); }}>Clear</button>}
            </div>
            <div className="table-scroll"><table><thead><tr><th>Event time</th><th>Service</th><th>Severity</th><th>Message</th><th>Latency</th><th>Status</th></tr></thead><tbody>
              {shown.map(log => <tr key={log.playbackKey || log._id} onClick={() => setSelectedLog(log)}><td className="mono secondary">{dateTime(log.createdAt)}</td><td className="service-cell">{log.agentname}</td><td><LevelBadge level={log.level}/></td><td><button className="log-link" onClick={e => { e.stopPropagation(); setSelectedLog(log); }}>{log.message}</button></td><td className="mono">{latency(log) == null ? "—" : `${latency(log)} ms`}</td><td className="mono secondary">{log.meta?.statusCode ?? "—"}</td></tr>)}
            </tbody></table></div>
            {!shown.length && <div className="empty">{loading ? "Waiting for logs…" : "No matching logs."}</div>}
            <div className="table-footer"><small>{filtered.length ? `${(currentPage-1)*perPage+1}–${Math.min(currentPage*perPage, filtered.length)} of ${filtered.length}` : "0 events"}</small><div><button className="button compact" disabled={currentPage <= 1} onClick={() => setPageIndex(currentPage-1)}>Previous</button><span className="page-count">{currentPage} / {lastPage}</span><button className="button compact" disabled={currentPage >= lastPage} onClick={() => setPageIndex(currentPage+1)}>Next</button></div></div>
          </section>}

          {page === "incidents" && <section className="panel incident-panel">
            <div className="section-heading"><h2>Incident records</h2><span className="small-label">{isDemo ? "Not part of playback" : `${snapshot.incidents.length} records`}</span></div>
            {isDemo ? <div className="empty">Demo playback reuses logs; it does not generate incidents. Switch to API mode to see stored incident records.</div> : incidentError ? <div className="empty">Unable to load incident records: {incidentError}</div> : !snapshot.incidents.length ? <div className="empty">No incident records returned.</div> : <div className="incident-list">{snapshot.incidents.map(incident => <article key={incident._id}><div><strong>{incident.agentname}</strong><span className="pill">{incident.status}</span></div><p>{incident.message}</p><small>{dateTime(incident.createdAt)}</small></article>)}</div>}
            <div className="section-heading diagnosis"><div><h2>AI diagnosis</h2><p>Not connected. Anomaly detection and Gemini / LangChain integration are planned separately.</p></div></div>
          </section>}
          {page === "settings" && <section className="panel settings-panel">
            <h2>Playback &amp; connection</h2>
            <div className="setting-row"><div><strong>Data source</strong><p>Use simulated playback or query the existing logs API.</p></div><select aria-label="Data source" value={mode} onChange={e => changeMode(e.target.value)}><option value="demo">Demo</option><option value="live">API</option></select></div>
            <div className="setting-row"><div><strong>Refresh interval</strong><p>Automatic refresh while this dashboard is open.</p></div><select aria-label="Refresh interval" value={intervalSeconds} onChange={e => setIntervalSeconds(Number(e.target.value))}><option value={5}>5 seconds</option><option value={10}>10 seconds</option><option value={30}>30 seconds</option></select></div>
            <div className="setting-row"><div><strong>Backend URL</strong><p className="mono break">{API_URL}</p></div><span className="small-label">Build setting</span></div>
            <div className="setting-row"><div><strong>API tenant</strong><p>{LIVE_TENANT} · sample data only until authentication is implemented.</p></div></div>
          </section>}
          <footer>Helix AI <span>·</span> {isDemo ? "Synthetic demonstration data" : "API data"} <span>·</span> No automatic database inserts during playback</footer>
        </div>
      </main>
      {selectedLog && <div className="modal-overlay" onClick={() => setSelectedLog(null)}><section role="dialog" aria-modal="true" aria-label="Log event details" className="panel modal" onClick={e => e.stopPropagation()}><div className="section-heading"><h2>Log event</h2><button className="button" onClick={() => setSelectedLog(null)} autoFocus>Close</button></div><LevelBadge level={selectedLog.level}/><h3>{selectedLog.message}</h3><dl><dt>Service</dt><dd>{selectedLog.agentname}</dd><dt>Original event time</dt><dd>{dateTime(selectedLog.createdAt)}</dd><dt>Latency</dt><dd>{latency(selectedLog) == null ? "—" : `${latency(selectedLog)} ms`}</dd><dt>Status code</dt><dd>{selectedLog.meta?.statusCode ?? "—"}</dd><dt>Tenant</dt><dd>{selectedLog.tenantId}</dd><dt>Event ID</dt><dd className="mono break">{selectedLog._id}</dd></dl></section></div>}
    </div>
  );
}

function Metric({title,value,unit,detail,symbol,tone}) {
  return <article className="panel metric"><div className="metric-top"><span>{title}</span><span className={`metric-icon ${tone || ""}`} aria-hidden="true">{symbol}</span></div><div className="metric-value">{value}<small>{unit}</small></div><p>{detail}</p></article>;
}
function LevelBadge({level}) {
  return <span className={`level-badge ${level || "unknown"}`}><span className="dot"/>{level ? level.toUpperCase() : "UNKNOWN"}</span>;
}
function ServiceCard({name, log, onClick}) {
  const [title, initials] = SERVICE_INFO[name] || [name, name.slice(0,2).toUpperCase()];
  return <button className={`panel service-card ${log?.level || "unknown"}`} onClick={onClick}>
    <div className="card-top"><span className="service-icon">{initials}</span><LevelBadge level={log?.level}/></div>
    <h3>{title}</h3><small className="service-id">{name}</small>
    <p className="card-message">{log?.message || "Waiting for first event"}</p>
    <div className="card-data"><span>Latency<strong>{latency(log) == null ? "—" : `${latency(log)} ms`}</strong></span><span>Status<strong>{log?.meta?.statusCode ?? "—"}</strong></span></div>
    <div className="card-time"><span>{log ? dateTime(log.createdAt) : "No event"}</span><span aria-hidden="true">↗</span></div>
  </button>;
}
function LatencyChart({history,isDemo}) {
  const max = Math.max(100, ...history.map(h => h.avg || 0));
  const padded = [...Array(Math.max(0, 12-history.length)).fill(null), ...history];
  return <article className="panel chart-panel"><div className="section-heading"><div><h2>Latency trend</h2><p>Average latency per {isDemo ? "playback rotation" : "API refresh"} · last 12</p></div><span className="small-label">ms</span></div>
    <div className="bar-chart"><div className="axis"><span>{fmt(max)}</span><span>{fmt(Math.round(max/2))}</span><span>0</span></div><div className="bar-plot">
      {padded.map((point,i) => <div key={point?.date || `blank-${i}`} className="bar-slot" title={point ? `${time(point.date)}: ${point.avg == null ? "N/A" : point.avg + " ms"}` : undefined}><div className={`bar ${i === 11 ? "latest" : ""}`} style={{height: point?.avg != null ? `${Math.max(2,point.avg/max*100)}%` : "0%"}}/></div>)}
      {!history.length && <div className="chart-empty">Awaiting first sample</div>}
    </div></div><div className="chart-foot"><span>{time(history[0]?.date)}</span><span>{time(history.at(-1)?.date)}</span></div>
  </article>;
}
function SeverityChart({logs,isDemo}) {
  const counts = LEVELS.map(level => logs.filter(log => log.level === level).length);
  const total = logs.length;
  return <article className="panel chart-panel"><div className="section-heading"><div><h2>Severity distribution</h2><p>{isDemo ? "Current playback sample" : "Latest API page"}</p></div><span className="small-label">{total} events</span></div><div className="severity-stack" aria-label={`Info ${counts[0]}, warning ${counts[1]}, error ${counts[2]}`}>{LEVELS.map((l,i) => <span key={l} className={l} style={{width: total ? `${counts[i]/total*100}%` : "0%"}}/>)}</div><div className="severity-list">{LEVELS.map((l,i) => <div key={l}><span><i className={`legend-dot ${l}`}/>{({info:"Information", warn:"Warnings", error:"Errors"})[l]}</span><strong>{counts[i]} <small>{total ? Math.round(counts[i]/total*100) : 0}%</small></strong></div>)}</div></article>;
}
export default App;
