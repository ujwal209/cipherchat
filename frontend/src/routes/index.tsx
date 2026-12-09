import { createFileRoute } from "@tanstack/react-router";
import { LandingPage } from "@/components/landing-page";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "CipherChat · Messaging, groups, and stories" }] }),
  component: LandingPage,
});
