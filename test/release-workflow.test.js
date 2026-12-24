'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');

test('release metadata is consistent for the current version', () => {
  const pkg = require('../package.json');
  const lock = require('../package-lock.json');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(pkg.build.artifactName, 'Tristr-Flow-${version}-${arch}.${ext}');
  assert.equal(pkg.build.afterPack, 'scripts/after-pack.js');
  assert.equal(pkg.build.mac.extendInfo.ElectronSquirrelPreventDowngrades, true);
});

test('unsigned macOS releases receive a complete ad-hoc bundle signature', () => {
  const hook = fs.readFileSync(path.join(root, 'scripts/after-pack.js'), 'utf8');
  assert.match(hook, /electronPlatformName !== 'darwin'/);
  assert.match(hook, /codesign/);
  assert.match(hook, /'--deep'/);
  assert.match(hook, /'--sign', '-'/);
});

test('hardened releases preserve Electron runtime and media automation entitlements', () => {
  const pkg = require('../package.json');
  assert.equal(typeof pkg.build.mac.entitlements, 'string');
  const entitlements = fs.readFileSync(path.join(root, pkg.build.mac.entitlements), 'utf8');
  for (const key of [
    'com.apple.security.cs.allow-jit',
    'com.apple.security.cs.allow-unsigned-executable-memory',
    'com.apple.security.cs.disable-library-validation',
    'com.apple.security.automation.apple-events',
  ]) {
    assert.ok(entitlements.includes(`<key>${key}</key>\n    <true/>`), `Missing entitlement: ${key}`);
  }
});

test('release recovery uses a fixed signing tool and the immutable requested tag', () => {
  const pkg = require('../package.json');
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  assert.equal(pkg.devDependencies['electron-builder'], '26.16.1');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /ref: refs\/tags\/\$\{\{ env\.RELEASE_TAG \}\}/);
  assert.match(workflow, /npm exec --yes --package=electron-builder@26\.16\.1 -- electron-builder/);
  assert.match(workflow, /process\.env\.RELEASE_TAG/);
  assert.match(workflow, /gh release create "\$RELEASE_TAG"/);
  const validation = workflow.match(/- name: Validate release tag[\s\S]*?node <<'NODE'\n([\s\S]*?)\n\s+NODE/);
  assert.ok(validation, 'Release tag validation must run before checkout');
  assert.ok(workflow.indexOf('- name: Validate release tag') < workflow.indexOf('- name: Check out repository'));
  for (const tag of ['v0.1.4', 'main', '../v0.1.4', 'v0.1.4\nmain', '']) {
    const result = spawnSync(process.execPath, ['-e', validation[1]], {
      env: { ...process.env, RELEASE_TAG: tag },
    });
    assert.equal(result.status === 0, tag === 'v0.1.4', `Unexpected acceptance for ${JSON.stringify(tag)}`);
  }
});

test('release recovery can cross-build with an Intel host and checks both arm64 binaries', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  const config = require('js-yaml').load(workflow);
  const fallback = config.on.workflow_dispatch.inputs.intel_builder;
  assert.equal(fallback.type, 'boolean');
  assert.equal(fallback.default, false);
  assert.equal(config.jobs.release['runs-on'], "${{ inputs.intel_builder && 'macos-15-intel' || 'macos-latest' }}");
  assert.ok(workflow.includes('swiftc -target arm64-apple-macos'));
  for (const file of ['MacOS/Tristr Flow', 'Resources/bin/mediactl']) {
    assert.ok(workflow.includes(`lipo "$1/Contents/${file}" -verify_arch arm64`));
  }
});

test('tagged releases validate before publishing the arm64 macOS app', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  assert.match(workflow, /push:\s*\n\s+tags:\s*\n\s+- ['"]v\*['"]/);
  assert.match(workflow, /permissions:\s*\n\s+contents: write/);
  assert.match(workflow, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/);
  assert.match(workflow, /actions\/setup-node@820762786026740c76f36085b0efc47a31fe5020/);
  assert.match(workflow, /node-version: ['"]24['"]/);
  assert.match(workflow, /npm ci/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /electron-builder --mac --arm64 --publish never/);
  assert.match(workflow, /gh release (?:create|upload)/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(workflow, /RELEASE_TAG/);
});

test('production releases require Developer ID signing and Apple notarization', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');

  assert.match(workflow, /CSC_LINK: \$\{\{ secrets\.MAC_CSC_LINK \}\}/);
  assert.match(workflow, /CSC_KEY_PASSWORD: \$\{\{ secrets\.MAC_CSC_KEY_PASSWORD \}\}/);
  assert.match(workflow, /APPLE_API_KEY_BASE64: \$\{\{ secrets\.APPLE_API_KEY_BASE64 \}\}/);
  assert.match(workflow, /APPLE_API_KEY_ID: \$\{\{ secrets\.APPLE_API_KEY_ID \}\}/);
  assert.match(workflow, /APPLE_API_ISSUER: \$\{\{ secrets\.APPLE_API_ISSUER \}\}/);
  assert.match(workflow, /APPLE_API_KEY: \$\{\{ runner\.temp \}\}\/AuthKey_\$\{\{ secrets\.APPLE_API_KEY_ID \}\}\.p8/);
  assert.match(workflow, /--config\.mac\.hardenedRuntime=true/);
  assert.match(workflow, /--config\.forceCodeSigning=true/);
  assert.match(workflow, /codesign --verify --deep --strict/);
  assert.match(workflow, /test "\$team_id" = "\$MAC_DEVELOPER_TEAM_ID"/);
  assert.match(workflow, /spctl --assess --type execute/);
  assert.match(workflow, /xcrun stapler validate/);
});

test('every release bundle must satisfy the signed v0.1.11 update identity', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  const { env, jobs } = require('js-yaml').load(workflow);
  assert.equal(require('../package.json').build.appId, 'ai.pazi.tristrflow');
  assert.equal(env.MAC_UPDATE_REQUIREMENT, [
    'identifier "ai.pazi.tristrflow" and anchor apple generic',
    'and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */',
    'and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */',
    'and certificate leaf[subject.OU] = RM6AG38FWP',
  ].join(' '));
  const checks = jobs.release.steps.find(step => step.name.startsWith('Verify Developer ID')).run;
  const gate = checks.match(/verify_bundle\(\) \{([\s\S]*?)\n\}/)[1];
  assert.ok(gate.includes('test "$(plutil -extract CFBundleIdentifier raw "$1/Contents/Info.plist")" = ai.pazi.tristrflow'));
  assert.ok(gate.includes('codesign --verify --deep --strict --verbose=2 -R="$MAC_UPDATE_REQUIREMENT" "$1"'));
  for (const app of ['$app_path', '$mount_dir/Tristr Flow.app', '$zip_dir/Tristr Flow.app']) {
    assert.ok(checks.includes(`verify_bundle "${app}"`), `Missing update identity check for ${app}`);
  }
});

test('the release verifies the updater ZIP and publishes its metadata and blockmaps', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  const metadataStep = workflow.indexOf('- name: Verify macOS update metadata');
  const publishStep = workflow.indexOf('- name: Publish verified GitHub release');
  assert.ok(metadataStep > 0 && publishStep > metadataStep);
  assert.match(workflow.slice(0, publishStep), /ditto -x -k "\$zip_path" "\$zip_dir"\s+verify_bundle "\$zip_dir\/Tristr Flow\.app"/);

  const publisher = workflow.slice(publishStep);
  for (const artifact of [
    '"$artifact_base.dmg"',
    '"$artifact_base.zip"',
    '"$artifact_base.dmg.blockmap"',
    '"$artifact_base.zip.blockmap"',
    'dist/latest-mac.yml',
  ]) {
    assert.ok(publisher.includes(artifact), `Missing release asset: ${artifact}`);
  }
});

test('release metadata verification rejects a mismatched update artifact', (t) => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  const validation = workflow.match(/- name: Verify macOS update metadata\s+run: \|\s+node <<'NODE'\n([\s\S]*?)\n\s+NODE/);
  assert.ok(validation);

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tristr-flow-release-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const dist = path.join(directory, 'dist');
  const resources = path.join(dist, 'mac-arm64', 'Tristr Flow.app', 'Contents', 'Resources');
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(path.join(resources, 'app-update.yml'), 'provider: github\nowner: zvone187\nrepo: Tristr-Flow\n');

  const files = ['zip', 'dmg'].map((extension) => {
    const url = `Tristr-Flow-0.1.9-arm64.${extension}`;
    const bytes = Buffer.from(`example ${extension}`);
    fs.writeFileSync(path.join(dist, url), bytes);
    fs.writeFileSync(path.join(dist, `${url}.blockmap`), 'example blockmap');
    return { url, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') };
  });
  fs.writeFileSync(path.join(dist, 'latest-mac.yml'), JSON.stringify({
    version: '0.1.9',
    files,
    path: files[0].url,
    sha512: files[0].sha512,
  }));
  const runValidation = () => spawnSync(process.execPath, [
    '-e', `process.chdir(${JSON.stringify(directory)});\n${validation[1]}`,
  ], {
    cwd: root,
    env: { ...process.env, RELEASE_TAG: 'v0.1.9' },
    encoding: 'utf8',
  });

  const valid = runValidation();
  assert.equal(valid.status, 0, valid.stderr);
  fs.writeFileSync(path.join(dist, files[0].url), 'changed zip');
  const invalid = runValidation();
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Unexpected artifact checksum/);
});
