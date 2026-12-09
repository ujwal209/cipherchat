import { withSession } from "./account-api";
import { api } from "./api";
import { displayPerson, type WirePerson } from "./chat-api";
import type { Profile } from "./models";

export type CallKind = "voice" | "video";
export type CallStatus = "ringing" | "accepted" | "declined" | "ended" | "cancelled" | "missed";
export interface WireCall {
  id: string;
  conversation_id: string;
  caller_id: string;
  recipient_id: string;
  peer: WirePerson | null;
  kind: CallKind;
  status: CallStatus;
  created_at: string;
  accepted_at?: string;
  ended_at?: string;
}
export type Call = Omit<WireCall, "peer"> & { peer: Profile | null };
export type CallSignal = { type: "call.signal"; call_id: string; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
export type CallEvent = CallSignal | { type: "call.update"; call: WireCall };

export function displayCall({ peer, ...call }: WireCall): Call {
  return { ...call, peer: peer ? displayPerson(peer) : null };
}

export const callApi = {
  list: () => withSession(async () => (await api.get<WireCall[]>("/api/calls")).data.map(displayCall)),
  ice: () => withSession(async () => (await api.get<RTCIceServer[]>("/api/calls/ice")).data),
  start: (id: string, kind: CallKind) => withSession(async () =>
    displayCall((await api.post<WireCall>("/api/calls", { conversation_id: id, kind })).data)),
  action: (id: string, action: "accept" | "decline" | "end") => withSession(async () =>
    displayCall((await api.patch<WireCall>(`/api/calls/${id}`, { action })).data)),
};
