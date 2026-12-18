// Identifies explicit page chrome and advertisements when preserving article illustrations.
export const articleClutter = [
  'nav', 'aside', 'footer', '[role="navigation"]', '[role="complementary"]', '[role="contentinfo"]',
  '[role="banner"]', '[hidden]', 'ins.adsbygoogle', '[data-ad-slot]', '[data-ad-client]',
  '.ad', '.ads', '.advertisement', '.ad-container', '.ad-slot', '.ad-banner', '.advertising',
  '.sidebar', '.related-posts', '.related-articles', '.recommended-articles', '.newsletter-signup',
  '#sidebar', '#related-posts', '#related-articles', '.cookie-banner', '.social-share',
].join(', ');
