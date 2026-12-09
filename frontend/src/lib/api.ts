import axios from "axios";

declare const __RENDER_API_ORIGIN__: string;

export const renderApiOrigin = __RENDER_API_ORIGIN__;

// The account API keeps session credentials in HTTP-only cookies.
export const api = axios.create({
  baseURL: renderApiOrigin
    ? undefined
    : import.meta.env.VITE_API_URL?.trim() || (import.meta.env.DEV ? "http://localhost:8000" : undefined),
  timeout: 10_000,
  withCredentials: true,
});

export function describeApiError(error: unknown) {
  if (axios.isAxiosError(error)) {
    if (!error.response) return "The service is unavailable. Try again in a moment.";
    const issue: unknown = error.response.data?.issues?.[0]?.message;
    if (typeof issue === "string") return issue.replace(/^Value error, /, "");
    const detail: unknown = error.response.data?.detail;
    if (typeof detail === "string") return detail;
  }
  return "Something went wrong. Try again.";
}
