import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/workspace/workspace";
import { sectionNames } from "@/lib/models";

export const Route = createFileRoute("/groups")({
  validateSearch: (search: Record<string, unknown>): { invite?: string } =>
    typeof search.invite === "string" ? { invite: search.invite } : {},
  head: () => ({ meta: [{ title: `${sectionNames.groups} · CipherChat` }] }),
  component: () => <Workspace section="groups" groupInvite={Route.useSearch().invite} />,
});
