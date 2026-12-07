import { useEffect } from "react";
import { useAuthStore } from "../stores/authStore";
import {
  authorizationIsForeground,
  onAuthorizationActivity,
} from "../services/auth/AuthorizationLifecycle";

/** Renew on foreground/online, coalescing the native and WebView event burst. */
export function useSessionRenewal(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    const unsubscribe = onAuthorizationActivity(() => {
      clearTimeout(timer);
      if (!authorizationIsForeground()) return;
      timer = setTimeout(() => {
        const auth = useAuthStore.getState();
        if (
          checking ||
          !authorizationIsForeground() ||
          (!auth.isLoggedIn && !auth.sessionRestoreFailed) ||
          auth.isLoading ||
          auth.authorization
        )
          return;
        checking = true;
        void auth.checkAuth().finally(() => {
          checking = false;
        });
      }, 300);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [ready]);
}
