import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/calls")({
  head: () => ({ meta: [{ title: `${sectionNames.calls} · CipherChat` }] }),
  component: () => <Workspace section="calls" />,
});
