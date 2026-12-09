import { Avatar as Primitive } from "radix-ui";
import { UsersRound } from "lucide-react";
import type { AvatarTone } from "@/lib/models";
import { cn } from "@/lib/utils";

export function Avatar({ name, tone, src, size = "medium", online, group }: {
  name: string;
  tone: AvatarTone;
  src?: string | null;
  size?: "tiny" | "small" | "medium" | "large";
  online?: boolean;
  group?: boolean;
}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return (
    <Primitive.Root className={cn("avatar", `avatar-${size}`)} data-tone={tone} aria-hidden="true">
      {src && <Primitive.Image src={src} className="avatar-image" alt="" />}
      <Primitive.Fallback className="avatar-inner">{group ? <UsersRound /> : initials}</Primitive.Fallback>
      {online && <span className="avatar-presence" />}
    </Primitive.Root>
  );
}
