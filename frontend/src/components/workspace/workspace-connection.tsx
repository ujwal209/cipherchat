import { useEffect, type ReactNode } from "react";
import { useAccount } from "@/components/auth/account-provider";
import { useWorkspace } from "@/lib/workspace-store";

export function WorkspaceConnection({ children }: { children: ReactNode }) {
  const { profile, setProfile } = useAccount();
  const viewerId = profile?.id;
  useEffect(() => {
    if (!viewerId) return;
    return useWorkspace.getState().mount(viewerId, () => setProfile(null));
  }, [viewerId, setProfile]);
  return children;
}
