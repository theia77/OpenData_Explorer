/** Below this width side panes start collapsed. */
export const isNarrow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(max-width: 899px)').matches;
