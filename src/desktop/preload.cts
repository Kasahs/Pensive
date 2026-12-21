// Exposes native file dialogs, external links, and window controls to Reader's main frame.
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
  onAction: (callback: (action: string, path?: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: string, path?: string) => callback(action, path);
    ipcRenderer.on('reader:action', listener);
    return () => { ipcRenderer.removeListener('reader:action', listener); };
  },
});
