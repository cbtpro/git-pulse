import { useCallback, useLayoutEffect, useState } from "react";
import "./page-overlay.css";

/** Body-level stacking without letting a retained page's fading overlay leak. */
export function usePageOverlay(active: boolean) {
  const [container] = useState(() => {
    const element = document.createElement("div");
    element.className = "gp-page-overlay";
    return element;
  });
  useLayoutEffect(() => {
    document.body.append(container);
    return () => container.remove();
  }, [container]);
  useLayoutEffect(() => {
    container.hidden = !active;
    container.inert = !active;
    if (active) container.removeAttribute("aria-hidden");
    else container.setAttribute("aria-hidden", "true");
  }, [active, container]);
  return useCallback(() => container, [container]);
}
