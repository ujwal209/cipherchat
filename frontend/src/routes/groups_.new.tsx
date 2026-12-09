import { createFileRoute } from "@tanstack/react-router";
import { GroupCreationPage } from "@/components/workspace/group-creation-page";
import { Workspace } from "@/components/workspace/workspace";

export const Route = createFileRoute("/groups_/new")({
  head: () => ({ meta: [{ title: "Create a group · CipherChat" }] }),
  component: () => <Workspace section="groups"><GroupCreationPage /></Workspace>,
});
