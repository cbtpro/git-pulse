import { isTauri } from "@tauri-apps/api/core";

export function isIOSNative() {
  return (
    isTauri() &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
  );
}
