import { useEffect, useRef, useState } from 'react';

/**
 * False while a value keeps changing faster than `restMs`, true again once it has rested that long.
 * A single change counts as resting right away, so a click is never delayed.
 */
export function useIsResting(value: string | undefined, restMs: number): boolean {
  const lastChangeRef = useRef<number>(Number.NEGATIVE_INFINITY);
  const [state, setState] = useState({ value, isResting: true });

  if (state.value !== value) {
    setState({ value, isResting: state.value === undefined || value === undefined });
  }

  useEffect(() => {
    const now = performance.now();
    const isRepeat = now - lastChangeRef.current < restMs;
    lastChangeRef.current = now;

    if (!isRepeat) {
      setState((current) => current.isResting ? current : { value, isResting: true });
      return;
    }

    const timer = window.setTimeout(() => setState({ value, isResting: true }), restMs);
    return () => window.clearTimeout(timer);
  }, [restMs, value]);

  return state.value === value && state.isResting;
}
