import { useEffect, useState } from "react";

/**
 * True at the lg breakpoint and up (the inspector is a side column there);
 * null until the first measurement, so neither layout flashes on load.
 */
export function useIsDesktop() {
  const [desktop, setDesktop] = useState<boolean | null>(null);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return desktop;
}
