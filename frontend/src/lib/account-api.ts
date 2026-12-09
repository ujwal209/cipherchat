import axios from "axios";
import { api } from "./api";

export interface AccountProfile {
  id: string;
  name: string;
  username: string;
  email: string;
  email_verified: boolean;
  bio: string;
  date_of_birth: string | null;
  avatar_url: string | null;
  created_at: string;
}

export type ProfileEdit = Pick<AccountProfile, "name" | "username" | "bio" | "date_of_birth">;

let refreshing: Promise<AccountProfile> | undefined;

function refreshSession() {
  refreshing ??= api.post<AccountProfile>("/api/auth/refresh")
    .then(response => response.data)
    .finally(() => { refreshing = undefined; });
  return refreshing;
}

export function isSignedOut(error: unknown) {
  return axios.isAxiosError(error) && error.response?.status === 401;
}

export async function withSession<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!isSignedOut(error)) throw error;
    await refreshSession();
    return request();
  }
}

export const accountApi = {
  async restore() {
    try {
      return (await api.get<AccountProfile>("/api/profile")).data;
    } catch (error) {
      if (!isSignedOut(error)) throw error;
      return refreshSession();
    }
  },
  async login(email: string, password: string) {
    return (await api.post<AccountProfile>("/api/auth/login", { email, password })).data;
  },
  async register(input: { name: string; username: string; email: string; password: string; date_of_birth: string | null }) {
    return (await api.post<{ email_verification_required: boolean; code_sent: boolean }>("/api/auth/register", input)).data;
  },
  async logout() {
    await api.post("/api/auth/logout");
  },
  async requestReset(email: string) {
    await api.post("/api/auth/forgot-password", { email });
  },
  async resetPassword(token: string, password: string) {
    await api.post("/api/auth/reset-password", { token, password });
  },
  async requestVerification(email: string) {
    await api.post("/api/auth/resend-verification", { email });
  },
  async verifyEmail(email: string, code: string) {
    await api.post("/api/auth/verify-email", { email, code });
  },
  async updateProfile(input: ProfileEdit) {
    return withSession(async () => (await api.patch<AccountProfile>("/api/profile", input)).data);
  },
  async uploadProfilePhoto(file: File, progress: (percent: number) => void) {
    return withSession(async () => {
      const data = new FormData();
      data.set("file", file);
      const response = await api.post<AccountProfile>("/api/profile/photo", data, {
        timeout: 85_000,
        onUploadProgress: event => { if (event.progress !== undefined) progress(Math.round(event.progress * 100)); },
      });
      return response.data;
    });
  },
  async deleteProfile(password: string) {
    await withSession(() => api.delete("/api/profile", { data: { password } }));
  },
};

export function readActionToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
}

export function clearActionToken() {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", pathname + search);
}
