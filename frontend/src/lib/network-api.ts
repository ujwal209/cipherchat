import { withSession } from "./account-api";
import { api } from "./api";

export interface SocketLog {
  id: number;
  at: string;
  socket: string;
  direction: "system" | "incoming" | "outgoing";
  event: string;
  level: "info" | "warning";
  bytes: number | null;
  code: number | null;
  elapsed_ms: number | null;
}

export interface SocketSnapshot {
  connections: { id: string; opened_at: string; uptime_ms: number }[];
  gateway_open: number;
  gateway_accepted: number;
  gateway_rejected: number;
  incoming_frames: number;
  outgoing_frames: number;
  incoming_bytes: number;
  outgoing_bytes: number;
  server_started_at: string;
  events: SocketLog[];
}

export type BrowserSocketEvent = Pick<SocketLog, "event" | "level" | "code" | "elapsed_ms">;

export const loadSocketMonitor = (signal: AbortSignal) => withSession(async () =>
  (await api.get<SocketSnapshot>("/api/network/websocket", { signal })).data);
