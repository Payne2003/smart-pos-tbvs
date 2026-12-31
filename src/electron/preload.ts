import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge } from '@shared/types';

const api: DesktopBridge = {
  getServerConfig: () => ipcRenderer.invoke('smartpos:getServerConfig'),
  switchProfileMode: (mode) => ipcRenderer.invoke('smartpos:switchProfileMode', mode),
  listPrinters: () => ipcRenderer.invoke('smartpos:listPrinters'),
  printHtml: (options) => ipcRenderer.invoke('smartpos:printHtml', options),
  exportPdf: (options) => ipcRenderer.invoke('smartpos:exportPdf', options),
  openCashDrawer: (printerName) => ipcRenderer.invoke('smartpos:openCashDrawer', printerName),
  selectFolder: (defaultPath) => ipcRenderer.invoke('smartpos:selectFolder', defaultPath),
  selectFile: (filters) => ipcRenderer.invoke('smartpos:selectFile', filters),
  openFolderInExplorer: (targetPath) => ipcRenderer.invoke('smartpos:openFolderInExplorer', targetPath),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('smartpos:setAutoLaunch', enabled),
  getAutoLaunch: () => ipcRenderer.invoke('smartpos:getAutoLaunch'),
  getAppInfo: () => ipcRenderer.invoke('smartpos:getAppInfo'),
  openCustomerDisplay: () => ipcRenderer.invoke('smartpos:openCustomerDisplay'),
  updateCustomerDisplay: (payload) => ipcRenderer.invoke('smartpos:updateCustomerDisplay', payload),
  minimizeToTray: () => ipcRenderer.invoke('smartpos:minimizeToTray'),
};

contextBridge.exposeInMainWorld('smartpos', api);
