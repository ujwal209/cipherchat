import { withSession } from "./account-api";
import { api } from "./api";
import { displayChat, displayPerson, type WireChat, type WirePerson } from "./chat-api";
import type { Attachment, GroupInfo } from "./models";

export const pendingGroupInvite = "cipherchat.group-invite";

export type GroupChange =
  | { action: "details"; name: string; description: string; topic: string; admins_only: boolean }
  | { action: "add"; members: string[] }
  | { action: "remove" | "promote" | "demote" | "transfer"; member: string }
  | { action: "leave" | "delete" };

export const groupApi = {
  create: (
    input: { name: string; description: string; topic: string; admins_only: boolean; members: string[]; client_id: string },
    artwork: { photo: File | null; banner: File | null },
    progress: (percent: number) => void,
  ) => withSession(async () => {
    const form = new FormData();
    form.set("group", JSON.stringify(input));
    if (artwork.photo) form.set("photo", artwork.photo);
    if (artwork.banner) form.set("banner", artwork.banner);
    const response = await api.post<WireChat>("/api/groups", form, {
      timeout: 130_000,
      onUploadProgress: event => { if (event.progress !== undefined) progress(Math.round(event.progress * 100)); },
    });
    return displayChat(response.data);
  }),
  detail: (id: string) => withSession(async () => {
    const { data } = await api.get<{ group: GroupInfo; members: WirePerson[] }>(`/api/groups/${id}`);
    return { group: data.group, members: data.members.map(displayPerson) };
  }),
  change: (id: string, input: GroupChange) => withSession(() => api.patch(`/api/groups/${id}`, input)),
  invite: (id: string) => withSession(async () => (await api.post<{ token: string }>(`/api/groups/${id}/invite`)).data.token),
  join: (token: string) => withSession(async () => displayChat((await api.post<WireChat>("/api/groups/join", { token })).data)),
  photo: (id: string, file: File, placement: "photo" | "banner" = "photo", progress?: (value: number) => void) => withSession(() => {
    const data = new FormData();
    data.set("file", file);
    return api.post(`/api/groups/${id}/photo`, data, {
      params: { placement }, timeout: 85_000,
      onUploadProgress: event => { if (event.progress !== undefined) progress?.(Math.round(event.progress * 100)); },
    });
  }),
};

export type StoryColor = "forest" | "graphite" | "clay" | "sand";
export type StoryDraft = { text: string; color: StoryColor; privacy: "contacts" | "only_me" };
interface WireStory extends StoryDraft {
  id: string;
  owner: WirePerson;
  created_at: string;
  expires_at: string;
  seen: boolean;
  attachment: Attachment | null;
}

function displayStory({ owner, ...story }: WireStory) {
  return { ...story, owner: displayPerson(owner) };
}

export type Story = ReturnType<typeof displayStory>;

export const storyApi = {
  list: () => withSession(async () => (await api.get<WireStory[]>("/api/stories")).data.map(displayStory)),
  create: (draft: StoryDraft, file: File | null, progress: (value: number) => void) => withSession(async () => {
    let payload: StoryDraft | FormData = draft;
    if (file) {
      const form = new FormData();
      Object.entries(draft).forEach(([key, value]) => form.set(key, value));
      form.set("file", file);
      payload = form;
    }
    return displayStory((await api.post<WireStory>("/api/stories", payload, {
      timeout: 100_000,
      onUploadProgress: event => { if (file && event.progress !== undefined) progress(Math.round(event.progress * 100)); },
    })).data);
  }),
  view: (id: string) => withSession(() => api.post(`/api/stories/${id}/view`)),
  viewers: (id: string) => withSession(async () => (await api.get<WirePerson[]>(`/api/stories/${id}/viewers`)).data.map(displayPerson)),
  remove: (id: string) => withSession(() => api.delete(`/api/stories/${id}`)),
  reply: (id: string, content: string, clientId: string) =>
    withSession(() => api.post(`/api/stories/${id}/reply`, { content, client_id: clientId })),
  media: (id: string) => (api.defaults.baseURL ?? "").replace(/\/$/, "") + `/api/stories/${id}/media`,
};
