import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/auth/auth-screen";
import { authPages } from "@/lib/auth-pages";

export const Route = createFileRoute("/reset-password")({
  head: () => ({ meta: [{ title: `${authPages["reset-password"].title} · CipherChat` }] }),
  component: () => <AuthScreen mode="reset-password" />,
});
