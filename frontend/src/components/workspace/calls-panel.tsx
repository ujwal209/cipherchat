import { Link } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowUpRight, Phone, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { AppLoader } from "@/components/ui/app-loader";
import { useAccount } from "@/components/auth/account-provider";
import { describeApiError } from "@/lib/api";
import { callApi, type Call, type CallEvent } from "@/lib/call-api";
import { formatDay, formatTime } from "@/lib/utils";
import { useCalls } from "./call-provider";

export function CallsPanel() {
  const account = useAccount();
  const calling = useCalls();
  const [calls, setCalls] = useState<Call[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void callApi.list().then(
      rows => { if (active) { setCalls(rows); setError(""); } },
      failure => { if (active) setError(describeApiError(failure)); },
    ).finally(() => { if (active) setReady(true); });
    function update(event: Event) {
      if ((event as CustomEvent<CallEvent>).detail.type === "call.update") setRevision(value => value + 1);
    }
    window.addEventListener("cipherchat:call", update);
    return () => { active = false; window.removeEventListener("cipherchat:call", update); };
  }, [revision]);

  if (error) return <div className="section-error" role="alert">{error}
    <Button variant="outline" size="small" onClick={() => setRevision(value => value + 1)}>Try again</Button>
  </div>;
  if (!ready) return <AppLoader label="Loading calls" />;
  if (!calls.length) return <div className="feature-empty">
    <span className="feature-icon"><Phone size={24} /></span><h2>No calls yet</h2>
    <p>Start a voice or video call from a one-to-one chat.</p>
    <Button variant="outline" size="small" asChild><Link to="/chats">Open chats</Link></Button>
  </div>;

  return <div className="section-list">{calls.map(call => {
    const outgoing = call.caller_id === account.profile?.id;
    const Direction = outgoing ? ArrowUpRight : ArrowDownLeft;
    const Icon = call.kind === "video" ? Video : Phone;
    return <div key={call.id} className="section-row">
      <Avatar name={call.peer?.name ?? "Contact"} tone={call.peer?.tone ?? "mint"} src={call.peer?.avatarUrl} />
      <div className="section-row-text"><strong>{call.peer?.name ?? "Deleted account"}</strong><span className="call-history-status">
        <Direction size={14} /> {call.status === "missed" ? "Missed" : outgoing ? "Outgoing" : "Incoming"}
        {" · "}{formatDay(call.created_at)} {formatTime(call.created_at)}
      </span></div>
      <Button variant="outline" size="icon" aria-label={`Call ${call.peer?.name ?? "contact"}`} disabled={!call.peer || calling?.busy}
        onClick={() => void calling?.start(call.conversation_id, call.kind)}><Icon size={17} /></Button>
    </div>;
  })}</div>;
}
