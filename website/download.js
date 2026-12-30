// Select the native build only when the browser discloses reliable Mac architecture.
(async () => {
  const data = navigator.userAgentData;
  if (!data || data.platform !== 'macOS') return;
  try {
    const { architecture } = await data.getHighEntropyValues(['architecture']);
    const arm = architecture === 'arm';
    if (!arm && architecture !== 'x86') return;
    const arch = arm ? 'arm64' : 'x64';
    const label = arm ? 'Apple silicon' : 'Intel';
    const link = document.querySelector('#download');
    link.href = `https://github.com/Kasahs/Pensive/releases/latest/download/Pensive-mac-${arch}.dmg`;
    link.textContent = `Download for ${label} ↓`;
    document.querySelector('#architecture').textContent = `macOS · ${label}`;
  } catch { /* Universal is the safe default for Safari and unknown architecture. */ }
})();
