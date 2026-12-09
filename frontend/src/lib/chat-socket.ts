import { accountApi, isSignedOut, withSession } from "./account-api";
import { api, renderApiOrigin } from "./api";
import { displayMessage, type ClientEvent, type SendEvent, type ServerEvent } from "./chat-api";
import type { Message } from "./models";
import type { BrowserSocketEvent } from "./network-api";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

class ServerMessageError extends Error {}
type PendingMessage = { resolve: (message: Message) => void; reject: (reason: Error) => void; timer: number };

export function connectChat(callbacks: {
  status: (status: ConnectionStatus) => void;
  event: (event: ServerEvent) => void;
  signedOut: () => void;
  trace: (event: BrowserSocketEvent) => void;
}) {
  const base = new URL("/api/ws", renderApiOrigin || api.defaults.baseURL || window.location.origin);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  const pending = new Map<string, PendingMessage>();
  const ticketRequests = new AbortController();
  let socket: WebSocket | undefined;
  let stopped = false;
  let ready = false;
  let delay = 1000;
  let retry = 0;
  let probe: { id: string; start: number; timer: number; resolve: (ms: number) => void; reject: (reason: Error) => void } | undefined;

  function log(event: string, options: Partial<Omit<BrowserSocketEvent, "event">> = {}) {
    if (!stopped) callbacks.trace({ event, level: "info", code: null, elapsed_ms: null, ...options });
  }

  function finishProbe(settle: (request: NonNullable<typeof probe>) => void) {
    if (!probe) return;
    const result = probe;
    probe = undefined;
    window.clearTimeout(result.timer);
    settle(result);
  }

  function settle(id: string, process: (request: PendingMessage) => void) {
    const request = pending.get(id);
    if (!request) return;
    window.clearTimeout(request.timer);
    pending.delete(id);
    process(request);
  }

  function scheduleRetry() {
    if (stopped) return;
    log("browser.retry_scheduled", { elapsed_ms: delay });
    retry = window.setTimeout(dial, delay);
    delay = Math.min(delay * 2, 15_000);
  }

  async function dial() {
    if (stopped) return;
    callbacks.status("connecting");
    let protocols: string[] | undefined;
    if (renderApiOrigin) {
      log("browser.ticket_requested");
      try {
        const { data } = await withSession(() => api.post<{ ticket: string }>("/api/ws/ticket", undefined, {
          signal: ticketRequests.signal,
        }));
        if (typeof data?.ticket !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(data.ticket)) {
          throw new Error("The service did not issue a WebSocket ticket.");
        }
        protocols = ["cipherchat.v1", `ticket.${data.ticket}`];
      } catch (failure) {
        if (stopped) return;
        log("browser.ticket_failed", { level: "warning" });
        callbacks.status("disconnected");
        if (isSignedOut(failure)) callbacks.signedOut();
        else scheduleRetry();
        return;
      }
    }
    if (stopped) return;
    log("browser.connecting");
    socket = new WebSocket(base, protocols);
    socket.onopen = () => log("browser.open");
    socket.onerror = () => log("browser.error", { level: "warning" });
    socket.onmessage = event => {
      if (stopped) return;
      const notice = JSON.parse(event.data) as ServerEvent;
      if (notice.type === "monitor.pong") {
        if (notice.request_id === probe?.id) finishProbe(request => {
          const elapsed = performance.now() - request.start;
          log("browser.pong", { elapsed_ms: Math.round(elapsed) });
          request.resolve(elapsed);
        });
        return;
      }
      if (notice.type === "ready") {
        ready = true;
        delay = 1000;
        callbacks.status("connected");
        log("browser.ready");
      } else if (notice.type === "message") {
        settle(notice.message.client_id, request => request.resolve(displayMessage(notice.message)));
      } else if (notice.type === "error" && notice.client_id) {
        settle(notice.client_id, request => request.reject(new ServerMessageError(notice.detail)));
      }
      callbacks.event(notice);
    };
    socket.onclose = async event => {
      ready = false;
      finishProbe(request => request.reject(new Error("The connection closed before it replied.")));
      if (stopped) return;
      log("browser.closed", { code: event.code, level: event.wasClean ? "info" : "warning" });
      callbacks.status("disconnected");
      if (event.code === 4401) {
        try {
          await accountApi.restore();
        } catch (failure) {
          if (!stopped && isSignedOut(failure)) {
            callbacks.signedOut();
            return;
          }
        }
      }
      scheduleRetry();
    };
  }

  function publish(event: ClientEvent) {
    if (!ready || socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(event));
    return true;
  }

  dial();
  return {
    publish,
    sampleLatency() {
      if (probe) return Promise.reject(new Error("A latency check is already running."));
      return new Promise<number>((resolve, reject) => {
        const id = crypto.randomUUID();
        const start = performance.now();
        if (!publish({ type: "monitor.ping", request_id: id })) {
          reject(new Error("The WebSocket is reconnecting. Try again once connected."));
          return;
        }
        const timer = window.setTimeout(() => finishProbe(request => {
          log("browser.probe_timeout", { level: "warning", elapsed_ms: 5000 });
          request.reject(new Error("No reply within 5 seconds."));
        }), 5000);
        probe = { id, start, timer, resolve, reject };
      });
    },
    async send(event: SendEvent, fallback: () => Promise<Message>) {
      try {
        return await new Promise<Message>((resolve, reject) => {
          if (!publish(event)) {
            reject(new Error("Socket unavailable"));
            return;
          }
          const timer = window.setTimeout(() => settle(event.client_id, request => request.reject(new Error("Message timed out"))), 3500);
          pending.set(event.client_id, { resolve, reject, timer });
        });
      } catch (failure) {
        if (failure instanceof ServerMessageError) throw failure;
        return fallback();
      }
    },
    close() {
      stopped = true;
      ready = false;
      ticketRequests.abort();
      window.clearTimeout(retry);
      finishProbe(request => request.reject(new Error("The connection closed before it replied.")));
      for (const id of pending.keys()) settle(id, request => request.reject(new Error("Socket closed")));
      socket?.close();
    },
  };
}
