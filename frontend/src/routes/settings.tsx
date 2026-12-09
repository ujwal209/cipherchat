import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/settings")({
  head: () => ({ meta: [{ title: `${sectionNames.settings} · CipherChat` }] }),
  component: () => <Workspace section="settings" />,
});
