import { createRootRoute, HeadContent, Link, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AccountProvider } from "@/components/auth/account-provider";
import { WorkspaceConnection } from "@/components/workspace/workspace-connection";
import { CallProvider } from "@/components/workspace/call-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { AppActivity } from "@/components/app-activity";
import { PhotoViewerProvider } from "@/components/media/photo-viewer";
import { Button } from "@/components/ui/button";
import stylesheet from "@/styles/globals.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, interactive-widget=resizes-content" },
      { title: "CipherChat" },
      { name: "description", content: "The CipherChat messaging workspace." },
    ],
    links: [{ rel: "stylesheet", href: stylesheet }],
  }),
  shellComponent: RootDocument,
  notFoundComponent: () => (
    <main className="chat-no-selection min-h-dvh">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <Button asChild><Link to="/chats">Go to chats</Link></Button>
    </main>
  ),
});

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head><HeadContent /></head>
      <body>
        <ThemeProvider>
          <AccountProvider>
            <WorkspaceConnection><CallProvider><PhotoViewerProvider><AppActivity>{children}</AppActivity></PhotoViewerProvider></CallProvider></WorkspaceConnection>
          </AccountProvider>
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  );
}
