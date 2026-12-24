'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('prefs', {
  get: () => ipcRenderer.invoke('settings:get'),
  listVoices: () => ipcRenderer.invoke('settings:listVoices', { source: 'preferences' }),
  preview: (voiceId, speed) => ipcRenderer.invoke('settings:preview', { voiceId, speed, source: 'preferences' }),
  setVoice: (voiceId, voiceName) =>
    ipcRenderer.send('settings:setVoice', { voiceId, voiceName, source: 'preferences' }),
  setSpeed: (speed) => ipcRenderer.send('settings:setSpeed', { speed, source: 'preferences' }),
  setStability: (stability) => ipcRenderer.send('settings:setStability', { stability, source: 'preferences' }),
  setHotkey: (which, accel) => ipcRenderer.invoke('settings:setHotkey', { which, accel, source: 'preferences' }),
  setPauseMusic: (value) => ipcRenderer.send('settings:setPauseMusic', { value, source: 'preferences' }),
  setOverlayMode: (mode) => ipcRenderer.send('settings:setOverlayMode', { mode, source: 'preferences' }),
  setOpenAtLogin: (value) => ipcRenderer.invoke('settings:setOpenAtLogin', { value, source: 'preferences' }),
  setFontSize: (fontSize) => ipcRenderer.send('settings:setFontSize', { fontSize, source: 'preferences' }),
  setTheme: (theme) => ipcRenderer.send('settings:setTheme', { theme, source: 'preferences' }),
  close: () => ipcRenderer.send('settings:close'),
  account: () => ipcRenderer.invoke('account:get'),
  onPanel: (callback) => {
    const handler = (_event, panel) => callback(panel);
    ipcRenderer.on('settings:panel', handler);
    return () => ipcRenderer.removeListener('settings:panel', handler);
  },
  onAccountChanged: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('account:changed', handler);
    return () => ipcRenderer.removeListener('account:changed', handler);
  },
  logout: () => ipcRenderer.invoke('account:logout', { source: 'preferences' }),
  openBilling: (plan) => plan === undefined
    ? ipcRenderer.invoke('account:openBilling')
    : ipcRenderer.invoke('account:openBilling', plan),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  actOnUpdate: (phase) => ipcRenderer.invoke('update:act', phase),
  onUpdateChanged: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('update:changed', handler);
    return () => ipcRenderer.removeListener('update:changed', handler);
  },
  track: (event, properties) => ipcRenderer.send('analytics:track', { event, properties }),
});
