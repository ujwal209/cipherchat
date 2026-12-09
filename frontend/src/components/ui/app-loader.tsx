import { Brand } from "@/components/brand";
import { cn } from "@/lib/utils";

export function AppLoader({ label = "Loading CipherChat", size = "section" }: {
  label?: string; size?: "screen" | "section" | "inline";
}) {
  return <div className={cn("app-loader", `app-loader-${size}`)} role="status">
    <span className="loader-mark" aria-hidden="true"><Brand iconOnly /></span>
    <span className="loader-label">{label}</span>
    {size !== "inline" && <span className="loader-track" aria-hidden="true"><i /></span>}
  </div>;
}

export function RoutePending() {
  return <AppLoader size="screen" label="Opening workspace" />;
}
