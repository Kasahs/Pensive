// Applies the shared reading roles to an opted-in archived site through Electron's stylesheet handle.
import type { WebviewTag } from 'electron';
import { documentStyles } from './documents.js';
import { properties } from './palette.js';
import type { Palette } from './palette.js';

// Keep publisher graphics in their own colour space. The isolated guest only
// receives generated CSS. Removing the handle restores author styles in place.
const siteRules = `
  html body :where(*:not(svg,svg *,img,video,canvas,picture,[role=img],[role=img] *)) {
    background-color:transparent !important; color:inherit !important; text-shadow:none !important;
  }
  ${documentStyles('body', true)}
`;

export function themeWebPage(frame: WebviewTag, palette: Palette) {
  const sheet = `html:root { ${properties(palette)} background:var(--paper) !important; color:var(--text) !important; }` + siteRules;
  // Navigation or a quick second tint can retire a sheet before insertion resolves.
  const key = frame.insertCSS(sheet);
  return () => {
    void key.then(id => { if (frame.isConnected) return frame.removeInsertedCSS(id); }).catch(() => undefined);
  };
}
