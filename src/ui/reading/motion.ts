// Respects the system's reduced-motion preference for continuous scrolling.

export function readingScrollBehavior(): ScrollBehavior {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

