import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount } from "./auth/account-provider";
import { AppLoader } from "./ui/app-loader";

const publicPages = new Set(["/", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email"]);

export function AppActivity({ children }: { children: ReactNode }) {
  const account = useAccount();
  const navigating = useRouterState({ select: state => state.isLoading });
  const publicPage = useRouterState({ select: state => publicPages.has(state.location.pathname) });
  const [showProgress, setShowProgress] = useState(false);
  useEffect(() => {
    if (!navigating) {
      setShowProgress(false);
      return;
    }
    const delay = window.setTimeout(() => setShowProgress(true), 140);
    return () => window.clearTimeout(delay);
  }, [navigating]);

  if (!account.ready && !publicPage) return <AppLoader size="screen" />;
  return <>
    {navigating && showProgress && <div className="route-progress" role="progressbar" aria-label="Loading page"><i /></div>}
    {children}
  </>;
}
