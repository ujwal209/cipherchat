import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/auth/auth-screen";
import { authPages } from "@/lib/auth-pages";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: `${authPages["forgot-password"].title} · CipherChat` }] }),
  component: () => <AuthScreen mode="forgot-password" />,
});
