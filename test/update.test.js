'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createUpdateController } = require('../src/update');

const available = { isUpdateAvailable: true, updateInfo: { version: '0.1.10' } };

function setup({
  checkForUpdates = async () => available,
  downloadUpdate = async () => [],
} = {}) {
  const updater = new EventEmitter();
  const nativeUpdater = new EventEmitter();
  const calls = { check: 0, download: 0, install: 0 };
  const changes = [];
  const errors = [];
  updater.checkForUpdates = () => {
    calls.check++;
    return checkForUpdates(updater);
  };
  updater.downloadUpdate = () => {
    calls.download++;
    return downloadUpdate(updater);
  };
  updater.quitAndInstall = () => { calls.install++; };
  const controller = createUpdateController({
    updater,
    nativeUpdater,
    onChange: (next, previous) => changes.push({ next, previous }),
    onError: (action, error) => errors.push({ action, error }),
  });
  return { updater, nativeUpdater, calls, changes, errors, controller };
}

test('checking for stable upgrades requires a separate download action', async () => {
  const pending = Promise.withResolvers();
  const { updater, calls, controller } = setup({ checkForUpdates: () => pending.promise });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);

  const check = controller.check();
  assert.equal(controller.state.phase, 'checking');
  assert.equal(await controller.check(), null);
  await controller.download();
  controller.install();
  assert.deepEqual(calls, { check: 1, download: 0, install: 0 });

  pending.resolve(available);
  assert.deepEqual(await check, { available: true, version: '0.1.10', newlyAvailable: true });
  assert.equal(controller.state.phase, 'available');
  assert.equal((await controller.check()).newlyAvailable, false);
  assert.equal(calls.download, 0);
});

test('restart becomes available only after the native updater stages the signed app', async () => {
  const pending = Promise.withResolvers();
  const { updater, nativeUpdater, calls, changes, controller } = setup({
    downloadUpdate: () => pending.promise,
  });
  await controller.check();
  const download = controller.download();
  assert.equal(controller.state.phase, 'downloading');
  updater.emit('download-progress', { percent: 43.7 });
  assert.equal(controller.state.percent, 44);
  const duplicateDownload = controller.download();
  assert.equal(await controller.check(), null);
  assert.equal(calls.download, 1);

  updater.emit('update-downloaded', available.updateInfo);
  pending.resolve([]);
  await Promise.all([download, duplicateDownload]);
  assert.equal(controller.state.phase, 'downloading');
  controller.install();
  assert.equal(calls.install, 0);

  nativeUpdater.emit('update-downloaded');
  const { next, previous } = changes.at(-1);
  assert.equal(previous.phase, 'downloading');
  assert.equal(next.phase, 'ready');
  assert.equal(next.version, '0.1.10');
  assert.equal(await controller.check(), null);
  controller.install();
  controller.install();
  assert.equal(controller.state.phase, 'installing');
  assert.equal(calls.install, 1);
});

test('a failed check preserves the known update and a successful current check clears it', async () => {
  const failure = new Error('Release feed unavailable');
  let result = available;
  const { controller, errors } = setup({
    async checkForUpdates(emitter) {
      if (result === failure) {
        emitter.emit('error', failure);
        throw failure;
      }
      return result;
    },
  });
  await controller.check();
  result = failure;
  await assert.rejects(controller.check(), failure);
  assert.equal(controller.state.phase, 'available');
  assert.equal(controller.state.version, '0.1.10');
  assert.deepEqual(errors, []);

  result = { isUpdateAvailable: false, updateInfo: { version: '0.1.10' } };
  assert.equal((await controller.check()).available, false);
  assert.equal(controller.state.phase, 'idle');
});

test('download and signature verification failures each allow retry with one error', async () => {
  const downloadError = new Error('Download interrupted');
  const verificationError = new Error('macOS rejected the update signature');
  let first = true;
  const { updater, nativeUpdater, errors, controller } = setup({
    async downloadUpdate(emitter) {
      if (first) {
        first = false;
        emitter.emit('error', downloadError);
        throw downloadError;
      }
      return [];
    },
  });
  await controller.check();
  await controller.download();
  assert.equal(controller.state.phase, 'available');
  assert.deepEqual(errors, [{ action: 'download', error: downloadError }]);

  await controller.download();
  updater.emit('error', verificationError);
  updater.emit('error', verificationError);
  assert.equal(controller.state.phase, 'available');
  assert.deepEqual(errors, [
    { action: 'download', error: downloadError },
    { action: 'download', error: verificationError },
  ]);
  nativeUpdater.emit('update-downloaded');
  assert.equal(controller.state.phase, 'available');

  await controller.download();
  nativeUpdater.emit('update-not-available');
  assert.equal(controller.state.phase, 'available');
  assert.equal(errors.at(-1).action, 'download');

  await controller.download();
  nativeUpdater.emit('update-downloaded');
  assert.equal(controller.state.phase, 'ready');
});

test('Preferences receives current state, progress, and safe retry information', async () => {
  let result = null;
  const { updater, controller } = setup({ checkForUpdates: async () => result });
  const snapshot = () => controller.snapshot('0.1.9');
  assert.equal(snapshot().checked, false);
  await assert.rejects(controller.check(), /no version/);
  assert.equal(snapshot().checked, false);
  assert.match(snapshot().error, /check/);
  result = available;
  await controller.check();
  assert.deepEqual(snapshot(), {
    version: '0.1.9', phase: 'available', availableVersion: '0.1.10',
    percent: null, checked: true, error: null,
  });
  await controller.download();
  updater.emit('download-progress', { percent: 30 });
  assert.equal(snapshot().percent, 30);
  updater.emit('error', new Error('Private upstream URL'));
  assert.equal(snapshot().error, 'Download failed. Try again.');
  await controller.download();
  assert.equal(snapshot().error, null);
});

test('a native install failure restores the restart action', async () => {
  const { updater, nativeUpdater, calls, errors, controller } = setup();
  await controller.check();
  await controller.download();
  nativeUpdater.emit('update-downloaded');
  controller.install();

  const failure = new Error('macOS could not replace the app bundle');
  updater.emit('error', failure);
  updater.emit('error', failure);
  assert.equal(controller.state.phase, 'ready');
  assert.deepEqual(errors, [{ action: 'install', error: failure }]);

  controller.install();
  assert.equal(calls.install, 2);
});
