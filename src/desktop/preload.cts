// Exposes native file dialogs, external links, window controls, and update status to Pensive's main frame.
const { contextBridge, ipcRenderer, webUtils } = require('electron') as typeof import('electron');

if (process.isMainFrame) contextBridge.exposeInMainWorld('desktop', {
  chooseFile: (): Promise<string | null> => ipcRenderer.invoke('reader:choose-file'),
  chooseExecutable: (): Promise<string | null> => ipcRenderer.invoke('reader:choose-executable'),
  chooseBackup: (): Promise<string | null> => ipcRenderer.invoke('reader:choose-backup'),
  filePath: (file: File): string => webUtils.getPathForFile(file),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('reader:external', url),
  widgetIsolated: (token: string): Promise<boolean> => ipcRenderer.invoke('reader:widget-isolated', token),
  setWindowButtonsVisible: (visible: boolean): Promise<void> => ipcRenderer.invoke('reader:window-buttons', visible),
  startArticle: (guestId: number, id: string) => ipcRenderer.invoke('reader:article-start', guestId, id),
  cacheArticle: (id: string, reload: boolean, width: number, height: number) => ipcRenderer.invoke('reader:article-cache', id, reload, width, height),
  prepareArticle: (id: string, width: number, height: number) => ipcRenderer.invoke('reader:article-prepare', id, width, height),
  updateState: (): Promise<import('../shared/updates.js').UpdateState> => ipcRenderer.invoke('reader:update-state'),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('reader:update-check'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('reader:update-install'),
  quitForUpdate: (): Promise<void> => ipcRenderer.invoke('reader:update-quit'),
  onUpdate: (callback: (state: import('../shared/updates.js').UpdateState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: import('../shared/updates.js').UpdateState) => callback(state);
    ipcRenderer.on('reader:update-state', listener);
    return () => { ipcRenderer.removeListener('reader:update-state', listener); };
  },
  onAction: (callback: (action: string, path?: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: string, path?: string) => callback(action, path);
    ipcRenderer.on('reader:action', listener);
    return () => { ipcRenderer.removeListener('reader:action', listener); };
  },
});
