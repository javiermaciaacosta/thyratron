import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('thyratronDesktop', {
  isElectron: true,
  platform: process.platform,
  openFolderDialog: (): Promise<string | null> => ipcRenderer.invoke('dialog:open-folder'),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-external', url),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke('app:check-updates'),
  relaunchApp: (): Promise<void> => ipcRenderer.invoke('app:relaunch'),
});
