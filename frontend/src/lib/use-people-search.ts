import { useEffect, useState } from "react";
import { describeApiError } from "./api";
import { chatApi } from "./chat-api";
import type { Profile } from "./models";

export function usePeopleSearch(query: string, enabled = true) {
  const term = query.trim();
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{ key: string; people: Profile[]; error: string }>();
  const key = `${revision}:${term}`;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const people = await chatApi.directory(term, controller.signal);
        if (!controller.signal.aborted) setResponse({ key, people, error: "" });
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ key, people: [], error: describeApiError(error) });
      }
    }, term ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, key, term]);

  const current = enabled && response?.key === key ? response : undefined;
  return {
    people: current?.people ?? [],
    error: current?.error ?? "",
    loading: enabled && !current,
    refresh: () => setRevision(value => value + 1),
  };
}
