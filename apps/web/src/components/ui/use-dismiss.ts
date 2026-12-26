'use client';

import { useEffect, useRef } from 'react';

/** Where a press must land to count as inside: a ref, or the id of a menu drawn elsewhere on the page (a portal). */
type Inside = { current: HTMLElement | null } | string;

/**
 * The one rule for everything that drops down: a press anywhere outside closes it, and so does Escape. It listens before the
 * page does (capture), so a control that keeps its own clicks to itself cannot leave a menu open.
 */
export function useDismiss(open: boolean, onClose: () => void, ...inside: Inside[]) {
  const latest = useRef({ onClose, inside });
  latest.current = { onClose, inside };
  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => {
      const at = e.target as Node;
      if (latest.current.inside.some((x) => (typeof x === 'string' ? document.getElementById(x) : x.current)?.contains(at))) return;
      latest.current.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latest.current.onClose();
    };
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
}
