import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False until this page can respond to clicks. Until then a click is lost, and a form would be sent
 * by the browser itself, with what was typed in the page address.
 */
export function useReady(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
