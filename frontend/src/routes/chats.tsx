import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/chats")({
  head: () => ({ meta: [{ title: `${sectionNames.chats} · CipherChat` }] }),
  component: () => <Workspace section="chats" />,
});
