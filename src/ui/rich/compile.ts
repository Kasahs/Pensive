// Transforms a small JSX reply block without evaluating it in the desktop renderer.
import { transform } from 'sucrase';

self.addEventListener('message', (event: MessageEvent<string>) => {
  try {
    if (typeof event.data !== 'string' || event.data.length > 45000) throw new Error('This component is too large to preview.');
    const { code } = transform(event.data, { transforms: ['jsx', 'imports'], jsxRuntime: 'classic', production: true, disableESTransforms: true });
    self.postMessage({ code });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'The JSX could not be compiled.' });
  }
});
