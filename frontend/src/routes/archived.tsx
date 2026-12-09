import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/archived")({
  head: () => ({ meta: [{ title: `${sectionNames.archived} · CipherChat` }] }),
  component: () => <Workspace section="archived" />,
});
