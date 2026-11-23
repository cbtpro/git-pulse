import "@arco-design/web-react/es/Drawer/style/css.js";
import { Drawer, type DrawerProps } from "@arco-design/web-react";
import type { PropsWithChildren } from "react";
import { usePageActive } from "./PageState";
import { useBackDismiss } from "../../hooks/useMobileNavigation";
import { usePageOverlay } from "./usePageOverlay";

/** Retained pages must not keep an invisible drawer's focus trap active. */
export function PageDrawer(
  props: PropsWithChildren<
    Omit<DrawerProps, "onCancel"> & { onCancel?: () => void }
  >,
) {
  const active = usePageActive();
  const popupContainer = usePageOverlay(active);
  useBackDismiss(Boolean(active && props.visible), () => props.onCancel?.());
  return (
    <Drawer
      {...props}
      getPopupContainer={props.getPopupContainer || popupContainer}
      escToExit={active && props.escToExit !== false}
      visible={active && props.visible}
      unmountOnExit={active ? props.unmountOnExit : false}
    />
  );
}
