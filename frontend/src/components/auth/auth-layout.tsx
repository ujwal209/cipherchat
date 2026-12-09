import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";

export function AuthLayout({ children }: { children: ReactNode }) {
  return <main className="auth-layout auth-split">
    <div className="auth-main">
      <Link to="/" className="auth-brand" aria-label="CipherChat home"><Brand /></Link>
      <div className="auth-form-wrap">{children}</div>
    </div>
    <aside className="auth-visual" aria-hidden="true">
      <img src="/images/friends-coffee.webp" width={900} height={1350} alt="" loading="lazy" />
    </aside>
  </main>;
}
