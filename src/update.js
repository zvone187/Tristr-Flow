'use strict';

function createUpdateController({ updater, nativeUpdater, onChange, onError }) {
  updater.autoDownload = false;
  // After the user requests a download, stage it through Squirrel so it
  // verifies the app signature before we offer to restart.
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;

  let state = { phase: 'idle' };
  function changeState(next) {
    const previous = state;
    state = next;
    onChange(next, previous);
  }

  function handleError(error) {
    const { phase, version } = state;
    if (phase === 'downloading') {
      changeState({ phase: 'available', version });
      onError('download', error);
    } else if (phase === 'installing') {
      changeState({ phase: 'ready', version });
      onError('install', error);
    }
  }

  updater.on('error', handleError);
  updater.on('download-progress', ({ percent }) => {
    if (state.phase !== 'downloading' || !Number.isFinite(percent)) return;
    const rounded = Math.round(Math.max(0, Math.min(100, percent)));
    if (rounded !== state.percent) changeState({ ...state, percent: rounded });
  });
  nativeUpdater.on('update-downloaded', () => {
    if (state.phase === 'downloading') changeState({ phase: 'ready', version: state.version });
  });
  nativeUpdater.on('update-not-available', () => {
    if (state.phase === 'downloading') handleError(new Error('macOS did not stage the downloaded update.'));
  });

  async function check() {
    if (state.phase !== 'idle' && state.phase !== 'available') return null;
    const previous = state;
    changeState({ phase: 'checking' });
    try {
      const result = await updater.checkForUpdates();
      const version = result?.updateInfo?.version;
      if (result?.isUpdateAvailable) {
        changeState({ phase: 'available', version });
        return { available: true, version, newlyAvailable: version !== previous.version };
      }
      changeState({ phase: 'idle' });
      return result ? { available: false, version, newlyAvailable: false } : null;
    } catch (error) {
      changeState(previous);
      throw error;
    }
  }

  async function download() {
    if (state.phase !== 'available') return;
    changeState({ phase: 'downloading', version: state.version });
    try {
      await updater.downloadUpdate();
    } catch (error) {
      handleError(error);
    }
  }

  function install() {
    if (state.phase !== 'ready') return;
    changeState({ phase: 'installing', version: state.version });
    try {
      updater.quitAndInstall();
    } catch (error) {
      handleError(error);
    }
  }

  return { get state() { return state; }, check, download, install };
}

module.exports = { createUpdateController };
