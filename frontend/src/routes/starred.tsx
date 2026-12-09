import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/starred")({
  head: () => ({ meta: [{ title: `${sectionNames.starred} · CipherChat` }] }),
  component: () => <Workspace section="starred" />,
});
