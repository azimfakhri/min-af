import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/**
 * For a control that goes away by itself, such as Cancel when the batch ends. Spread the result on the control or an
 * element around it. If it had the focus when `state` changed and the focus is now nowhere, `fallback` gets it.
 */
export function useFocusFallback(state: unknown, fallback: RefObject<HTMLElement | null>) {
  const focused = useRef(false);
  useLayoutEffect(() => {
    const target = fallback.current;
    if (!focused.current || !target) return;
    const { activeElement } = target.getRootNode() as Document | ShadowRoot;
    if (activeElement && activeElement !== document.body) return;
    focused.current = false;
    target.focus({ preventScroll: true });
  }, [state, fallback]);
  return {
    onFocus: () => {
      focused.current = true;
    },
    // React doesn't report the blur of an element it removes, so this only sees the user moving on.
    onBlur: (e: FocusEvent) => {
      // Switching tab or app also blurs, but the element is still the active one and gets the focus back.
      if ((e.target.getRootNode() as Document | ShadowRoot).activeElement !== e.target) focused.current = false;
    },
  };
}
