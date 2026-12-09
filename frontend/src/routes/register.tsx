import { createFileRoute } from "@tanstack/react-router";
import { AuthScreen } from "@/components/auth/auth-screen";
import { authPages } from "@/lib/auth-pages";

export const Route = createFileRoute("/register")({
  head: () => ({ meta: [{ title: `${authPages["register"].title} · CipherChat` }] }),
  component: () => <AuthScreen mode="register" />,
});
