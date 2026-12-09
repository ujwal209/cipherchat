import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/contacts")({
  head: () => ({ meta: [{ title: `${sectionNames.contacts} · CipherChat` }] }),
  component: () => <Workspace section="contacts" />,
});
