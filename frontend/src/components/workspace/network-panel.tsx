import { Activity, ArrowDownToLine, ArrowUpFromLine, Pause, Play, Radio, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { AppLoader } from "@/components/ui/app-loader";
import { Button } from "@/components/ui/button";
import { describeApiError } from "@/lib/api";
import { loadSocketMonitor, type SocketLog, type SocketSnapshot } from "@/lib/network-api";
import { formatTime } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-store";

const number = new Intl.NumberFormat("en");
const clock = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hour12: false });
const flow = { incoming: "Received", outgoing: "Sent", system: "System" };
type Filter = "all" | "system" | "incoming" | "outgoing" | "warning";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Entry({ log }: { log: SocketLog }) {
  return <tr data-level={log.level}>
    <td><time dateTime={log.at}>{clock.format(new Date(log.at))}</time></td>
    <td><span className="network-flow" data-direction={log.direction}>{flow[log.direction]}</span></td>
    <td><strong>{log.event}</strong>{log.code !== null && <small>Code {log.code}</small>}</td>
    <td><code>{log.socket}</code></td>
    <td>{log.bytes !== null ? formatBytes(log.bytes) : log.elapsed_ms !== null ? `${number.format(log.elapsed_ms)} ms` : "—"}</td>
  </tr>;
}

export function NetworkPanel() {
  const connection = useWorkspace(state => state.connection);
  const browserLog = useWorkspace(state => state.socketTrace);
  const sampleLatency = useWorkspace(state => state.sampleLatency);
  const [snapshot, setSnapshot] = useState<SocketSnapshot>();
  const [revised, setRevised] = useState(0);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");
  const [rtt, setRtt] = useState<number | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [probeError, setProbeError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    async function refresh() {
      if (inFlight) return;
      inFlight = true;
      try {
        const data = await loadSocketMonitor(controller.signal);
        if (!controller.signal.aborted) { setSnapshot(data); setError(""); }
      } catch (failure) {
        if (!controller.signal.aborted) setError(describeApiError(failure));
      } finally {
        inFlight = false;
      }
    }
    void refresh();
    const timer = paused ? undefined : window.setInterval(() => { if (!document.hidden) void refresh(); }, 1800);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [paused, revised]);

  async function measure() {
    setMeasuring(true);
    setProbeError("");
    try {
      setRtt(await sampleLatency());
      setRevised(value => value + 1);
    } catch (failure) {
      setProbeError(failure instanceof Error ? failure.message : "Latency check failed.");
    } finally {
      setMeasuring(false);
    }
  }

  const events = snapshot?.events.filter(log => filter === "all" || (filter === "warning" ? log.level === "warning" : log.direction === filter));
  const status = { connected: "Connected", connecting: "Connecting", disconnected: "Reconnecting" }[connection];
  return <div className="network-monitor">
    <div className="network-monitor-heading">
      <div><h2><Radio size={20} />WebSocket gateway</h2><p>Application traffic on <code>/api/ws</code></p></div>
      <span className="network-live" data-connected={connection === "connected"} role="status"><i />{status}</span>
    </div>
    {snapshot ? <>
      <dl className="network-stats">
        <div><dt><Activity size={15} />Open sockets</dt><dd>{number.format(snapshot.gateway_open)}</dd>
          <small>{snapshot.connections.length} for your account</small></div>
        <div><dt><ArrowDownToLine size={15} />Frames received</dt><dd>{number.format(snapshot.incoming_frames)}</dd>
          <small>{formatBytes(snapshot.incoming_bytes)} of payload</small></div>
        <div><dt><ArrowUpFromLine size={15} />Frames sent</dt><dd>{number.format(snapshot.outgoing_frames)}</dd>
          <small>{formatBytes(snapshot.outgoing_bytes)} of payload</small></div>
        <div><dt><Radio size={15} />Last application RTT</dt><dd>{rtt === null ? "—" : `${number.format(Math.round(rtt))} ms`}</dd>
          <button className="network-action" type="button" onClick={() => void measure()} disabled={measuring || connection !== "connected"}>
            {measuring ? "Measuring…" : "Measure latency"}
          </button></div>
      </dl>
      {probeError && <p className="field-error" role="alert">{probeError}</p>}
      <p className="network-since">Gateway totals since {formatTime(snapshot.server_started_at)} · {number.format(snapshot.gateway_accepted)} opened · {number.format(snapshot.gateway_rejected)} rejected</p>
      {!!snapshot.connections.length && <details className="network-detail"><summary>Open sockets for your account</summary>
        <ul>{snapshot.connections.map(socket => <li key={socket.id}>
          <code>{socket.id}</code><span>Connected at {formatTime(socket.opened_at)}</span>
        </li>)}</ul>
      </details>}
    </> : !error && <AppLoader label="Loading WebSocket activity" />}
    {error && <div className="section-error" role="alert">{error}<Button size="small" variant="outline"
      onClick={() => setRevised(value => value + 1)}>Try again</Button></div>}
    {snapshot && <section className="network-log" aria-labelledby="network-log-title">
      <header className="network-log-head">
        <div><h2 id="network-log-title">Activity log</h2><p>Your account’s most recent WebSocket events.</p></div>
        <div className="network-filters">
          <select aria-label="Filter network events" value={filter} onChange={event => setFilter(event.target.value as Filter)}>
            <option value="all">All events</option><option value="system">Connection & gateway</option>
            <option value="incoming">Received</option><option value="outgoing">Sent</option><option value="warning">Warnings</option>
          </select>
          <Button variant="outline" size="small" onClick={() => setPaused(value => !value)}>
            {paused ? <Play size={14} /> : <Pause size={14} />}{paused ? "Resume" : "Pause"}
          </Button>
          {paused && <Button variant="ghost" size="icon" aria-label="Refresh network log" onClick={() => setRevised(value => value + 1)}>
            <RefreshCw size={16} />
          </Button>}
        </div>
      </header>
      <div className="network-table-wrap" tabIndex={0} aria-label="WebSocket gateway log">
        {events?.length ? <table>
          <thead><tr><th>Time</th><th>Flow</th><th>Event</th><th>Socket</th><th>Size / time</th></tr></thead>
          <tbody>{events.map(log => <Entry key={log.id} log={log} />)}</tbody>
        </table> : <p className="list-empty">{filter === "all" ? "Waiting for events on your WebSocket." : "No events match this filter."}</p>}
      </div>
    </section>}
    <details className="network-detail">
      <summary>This tab’s connection log</summary>
      {browserLog.length ? <div className="network-table-wrap" tabIndex={0} aria-label="Browser connection log">
        <table><thead><tr><th>Time</th><th>Flow</th><th>Event</th><th>Socket</th><th>Size / time</th></tr></thead>
          <tbody>{browserLog.map(log => <Entry key={log.id} log={log} />)}</tbody></table>
      </div> : <p className="list-empty">Waiting for browser connection events.</p>}
    </details>
  </div>;
}
