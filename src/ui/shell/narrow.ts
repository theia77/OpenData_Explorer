/** Below this width side panes start collapsed. */
export const isNarrow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(max-width: 899px)').matches;

/** A phone, upright or on its side: too little height or width for an open ribbon. */
export const isPhone = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(max-width: 599px), (max-height: 499px)').matches;
