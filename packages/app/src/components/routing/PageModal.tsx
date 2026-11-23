import { Modal, type ModalProps } from "@arco-design/web-react";
import type { PropsWithChildren } from "react";
import { usePageActive } from "./PageState";
import { useBackDismiss } from "../../hooks/useMobileNavigation";
import { usePageOverlay } from "./usePageOverlay";

/** Hide inactive-page dialogs without resetting their drafts or trapping focus. */
export function PageModal(props: PropsWithChildren<ModalProps>) {
  const active = usePageActive();
  const popupContainer = usePageOverlay(active);
  useBackDismiss(Boolean(active && props.visible), () => {
    if (props.escToExit !== false) props.onCancel?.();
  });
  return (
    <Modal
      {...props}
      getPopupContainer={props.getPopupContainer || popupContainer}
      escToExit={active && props.escToExit !== false}
      visible={active && props.visible}
      unmountOnExit={active ? props.unmountOnExit : false}
    />
  );
}
