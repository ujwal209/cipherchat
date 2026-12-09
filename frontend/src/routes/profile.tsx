import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/profile")({
  head: () => ({ meta: [{ title: `${sectionNames.profile} · CipherChat` }] }),
  component: () => <Workspace section="profile" />,
});
