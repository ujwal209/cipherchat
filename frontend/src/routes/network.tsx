import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/network")({
  head: () => ({ meta: [{ title: `${sectionNames.network} · CipherChat` }] }),
  component: () => <Workspace section="network" />,
});
