import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/stories")({
  head: () => ({ meta: [{ title: `${sectionNames.stories} · CipherChat` }] }),
  component: () => <Workspace section="stories" />,
});
