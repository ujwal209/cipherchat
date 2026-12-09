import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { RoutePending } from "@/components/ui/app-loader";

export function getRouter() {
  return createRouter({
    routeTree, defaultPreload: "intent",
    defaultPendingComponent: RoutePending, defaultPendingMs: 320, defaultPendingMinMs: 250,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
