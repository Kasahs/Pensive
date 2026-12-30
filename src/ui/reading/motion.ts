// Resolves Pensive's motion preference for UI transitions and programmatic scrolling.
import type { Settings } from '../../shared/model.js';

export function watchMotionPreference(preference: Settings['motion']): () => void {
  const system = matchMedia('(prefers-reduced-motion: reduce)');
  const update = () => {
    document.documentElement.dataset.motion = preference === 'reduced' || (preference === 'system' && system.matches) ? 'reduced' : 'full';
  };
  update();
  system.addEventListener('change', update);
  return () => system.removeEventListener('change', update);
}

export function readingScrollBehavior(): ScrollBehavior {
  return document.documentElement.dataset.motion === 'reduced' ? 'instant' : 'smooth';
}

