import { Camera, CameraOff, Mic, MicOff, Phone, PhoneOff, Video, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAccount } from "@/components/auth/account-provider";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { describeApiError } from "@/lib/api";
import { callApi, displayCall, type Call, type CallEvent, type CallKind } from "@/lib/call-api";
import { useWorkspace } from "@/lib/workspace-store";

const CallContext = createContext<{ start: (id: string, kind: CallKind) => Promise<void>; busy: boolean } | null>(null);
const terminal = (call: Call) => call.status !== "ringing" && call.status !== "accepted";
const label: Record<Call["status"], string> = {
  ringing: "Ringing…", accepted: "Connecting…", missed: "No answer", cancelled: "Call cancelled",
  declined: "Call declined", ended: "Call ended",
};

export function useCalls() {
  return useContext(CallContext);
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { profile } = useAccount();
  const [call, setCall] = useState<Call | null>(null);
  const active = useRef<Call | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const local = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const localIce = useRef<RTCIceCandidateInit[]>([]);
  const remoteIce = useRef<RTCIceCandidateInit[]>([]);
  const canSignalIce = useRef(false);
  const offered = useRef(false);
  const serial = useRef(Promise.resolve());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(true);
  const [connected, setConnected] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const localView = useRef<HTMLVideoElement>(null);
  const remoteView = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);

  function snapshot(row: Call | null) {
    active.current = row;
    setCall(row);
  }

  function release() {
    generation.current++;
    if (pc.current) {
      pc.current.onconnectionstatechange = null;
      pc.current.onicecandidate = null;
      pc.current.ontrack = null;
      pc.current.close();
      pc.current = null;
    }
    local.current?.getTracks().forEach(track => track.stop());
    local.current = null;
    setRemote(null);
    localIce.current = [];
    remoteIce.current = [];
    canSignalIce.current = false;
    offered.current = false;
    setConnected(0);
    setMuted(false);
    setCamera(true);
  }

  function emit(fields: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) {
    const id = active.current?.id;
    if (!id || !useWorkspace.getState().signalCall({ type: "call.signal", call_id: id, ...fields })) {
      throw new Error("Messaging disconnected during the call.");
    }
  }

  async function prepare(kind: CallKind) {
    const current = generation.current;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Calling needs a browser with camera and microphone access.");
    const iceServers = await callApi.ice();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === "video" });
    if (current !== generation.current) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error("The call has already ended.");
    }
    local.current = stream;
    const peer = new RTCPeerConnection({ iceServers });
    pc.current = peer;
    for (const track of stream.getTracks()) peer.addTrack(track, stream);
    peer.ontrack = event => setRemote(event.streams[0] ?? new MediaStream([event.track]));
    peer.onicecandidate = event => {
      if (!event.candidate?.candidate || peer !== pc.current) return;
      const candidate = event.candidate.toJSON();
      if (canSignalIce.current) {
        try { emit({ candidate }); } catch (failure) { setError(String(failure)); }
      } else localIce.current.push(candidate);
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") setConnected(value => value || Date.now());
      if (peer.connectionState === "failed") {
        setError("The peer connection could not be established.");
        void end("end");
      }
    };
    return peer;
  }

  function publishDescription(peer: RTCPeerConnection) {
    if (!peer.localDescription) return;
    emit({ description: peer.localDescription.toJSON() });
    canSignalIce.current = true;
    localIce.current.splice(0).forEach(candidate => emit({ candidate }));
  }

  async function onNotice(event: CallEvent, viewer: string) {
    if (event.type === "call.update") {
      const row = displayCall(event.call);
      if (active.current && active.current.id !== row.id) return;
      if (!active.current && !(row.status === "ringing" && row.recipient_id === viewer)
        && !(pc.current && row.caller_id === viewer)) return;
      if (row.status === "accepted" && row.recipient_id === viewer && !pc.current) {
        snapshot(null);
        return;
      }
      snapshot(row);
      if (terminal(row)) {
        release();
        return;
      }
      if (row.status === "accepted" && row.caller_id === viewer && pc.current && !offered.current) {
        const peer = pc.current;
        offered.current = true;
        await peer.setLocalDescription(await peer.createOffer());
        publishDescription(peer);
      }
      return;
    }
    const peer = pc.current;
    if (!peer || active.current?.id !== event.call_id) return;
    if (event.description) {
      await peer.setRemoteDescription(event.description);
      for (const candidate of remoteIce.current.splice(0)) await peer.addIceCandidate(candidate);
      if (event.description.type === "offer") {
        await peer.setLocalDescription(await peer.createAnswer());
        publishDescription(peer);
      }
    } else if (event.candidate) {
      if (peer.remoteDescription) await peer.addIceCandidate(event.candidate);
      else remoteIce.current.push(event.candidate);
    }
  }

  useEffect(() => {
    const viewer = profile?.id;
    if (!viewer) return;
    function receive(raw: Event) {
      const event = (raw as CustomEvent<CallEvent>).detail;
      serial.current = serial.current.then(() => onNotice(event, viewer!)).catch(failure => {
        setError(failure instanceof Error ? failure.message : "Unable to connect the call.");
      });
    }
    window.addEventListener("cipherchat:call", receive);
    return () => {
      window.removeEventListener("cipherchat:call", receive);
      release();
      snapshot(null);
    };
  }, [profile?.id]);

  useEffect(() => {
    if (localView.current) localView.current.srcObject = local.current;
    if (remoteView.current) remoteView.current.srcObject = remote;
    if (audio.current) audio.current.srcObject = remote;
  }, [call, remote]);

  useEffect(() => {
    if (!connected) { setSeconds(0); return; }
    const interval = window.setInterval(() => setSeconds(Math.floor((Date.now() - connected) / 1000)), 1000);
    return () => window.clearInterval(interval);
  }, [connected]);

  async function start(id: string, kind: CallKind) {
    if (active.current || pending) return;
    setPending(true);
    setError("");
    try {
      await prepare(kind);
      const row = await callApi.start(id, kind);
      if (!active.current) {
        snapshot(row);
        if (terminal(row)) release();
      }
    } catch (failure) {
      release();
      useWorkspace.setState({ notice: failure instanceof Error && !("response" in failure) ? failure.message : describeApiError(failure) });
    } finally {
      setPending(false);
    }
  }

  async function accept() {
    const row = active.current;
    if (!row || pending) return;
    setError("");
    setPending(true);
    try {
      await prepare(row.kind);
      const accepted = await callApi.action(row.id, "accept");
      if (active.current?.id === row.id && !terminal(active.current)) snapshot(accepted);
    } catch (failure) {
      release();
      setError(failure instanceof Error && !("response" in failure) ? failure.message : describeApiError(failure));
    } finally {
      setPending(false);
    }
  }

  async function end(action: "decline" | "end") {
    const row = active.current;
    if (!row) return;
    release();
    try {
      snapshot(await callApi.action(row.id, action));
    } catch (failure) {
      snapshot(null);
      useWorkspace.setState({ notice: describeApiError(failure) });
    }
  }

  const incoming = call?.status === "ringing" && call.recipient_id === profile?.id;
  return <CallContext.Provider value={{ start, busy: pending || !!call }}>
    {children}
    <Dialog.Root open={!!call} onOpenChange={open => {
      if (!open && call && terminal(call)) { setError(""); snapshot(null); }
    }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        {call && <Dialog.Content className="dialog-content call-dialog"
          onEscapeKeyDown={event => { if (!terminal(call)) event.preventDefault(); }}
          onPointerDownOutside={event => { if (!terminal(call)) event.preventDefault(); }}>
          <div className="dialog-heading"><Dialog.Title>{call.kind === "video" ? "Video call" : "Voice call"}</Dialog.Title>
            {terminal(call) && <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close"><X size={18} /></Button></Dialog.Close>}
          </div>
          <Dialog.Description className="info-description">{incoming ? "Incoming call" : connected
            ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : label[call.status]}</Dialog.Description>
          {call.kind === "video" && call.status === "accepted" ? <div className="call-video">
            <video ref={remoteView} autoPlay playsInline aria-label="Remote video" />
            <video ref={localView} autoPlay playsInline muted className="call-local" aria-label="Your video" />
          </div> : <div className="call-person">
            <Avatar name={call.peer?.name ?? "Contact"} tone={call.peer?.tone ?? "mint"} src={call.peer?.avatarUrl} size="large" />
            <strong>{call.peer?.name ?? "Contact"}</strong>
          </div>}
          {call.kind === "voice" && <audio ref={audio} autoPlay />}
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="call-actions">
            {incoming && <Button disabled={pending} onClick={() => void accept()}>{call.kind === "video" ? <Video size={17} /> : <Phone size={17} />}Accept</Button>}
            {call.status === "accepted" && <>
              <Button variant="outline" size="icon" aria-label={muted ? "Unmute mic" : "Mute mic"} onClick={() => {
                local.current?.getAudioTracks().forEach(track => { track.enabled = muted; });
                setMuted(!muted);
              }}>{muted ? <MicOff size={18} /> : <Mic size={18} />}</Button>
              {call.kind === "video" && <Button variant="outline" size="icon" aria-label={camera ? "Turn camera off" : "Turn camera on"} onClick={() => {
                local.current?.getVideoTracks().forEach(track => { track.enabled = !camera; });
                setCamera(!camera);
              }}>{camera ? <Camera size={18} /> : <CameraOff size={18} />}</Button>}
            </>}
            {terminal(call) ? <Dialog.Close asChild><Button variant="outline">Close</Button></Dialog.Close>
              : <Button className="hang-up" onClick={() => void end(incoming ? "decline" : "end")}><PhoneOff size={17} />
                {incoming ? "Decline" : call.status === "ringing" ? "Cancel" : "End"}</Button>}
          </div>
        </Dialog.Content>}
      </Dialog.Portal>
    </Dialog.Root>
  </CallContext.Provider>;
}
