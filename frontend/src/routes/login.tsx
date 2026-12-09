import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/auth/auth-screen";
import { authPages } from "@/lib/auth-pages";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: `${authPages["login"].title} · CipherChat` }] }),
  component: () => <AuthScreen mode="login" />,
});
