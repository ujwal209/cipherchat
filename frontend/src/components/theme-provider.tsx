import { useEffect } from "react";
import { useWorkspace } from "@/lib/workspace-store";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useWorkspace(state => state.theme);
  useEffect(() => {
    void useWorkspace.persist?.rehydrate();
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);
  return children;
}
