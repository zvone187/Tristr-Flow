# Tristr Flow for Android

The Android reader runs on Android 8 (API 26) and later. Its Google Play application ID is `ai.pazi.tristrflow.android`. The app targets API 36. It uses the same [Tristr Flow service](https://tristr-flow-5iy7.onrender.com) as iOS, Mac and the website. It has no provider keys, external checkout, analytics SDK or offline speech engine.

## Build and test

Use JDK 17, Android SDK Platform 36 and Build Tools 36.0.0. Set `ANDROID_HOME` to the SDK root. Open this directory in Android Studio or use the Gradle wrapper from this directory. Keep the adjacent `ios` folder. Its brand assets are shared with Android, and its audio recordings are used exclusively by tests.

```sh
./gradlew testDebugUnitTest lintDebug lintRelease assembleDebug bundleRelease
```

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`. Use a clean test emulator with no personal account. With only this emulator connected, run the following.

```sh
./gradlew connectedDebugAndroidTest
```

The account tests use fake HTTPS responses and real Android Keystore storage. They cover a recreated Google sign-in, signup, voice and balance data, expiry, consent reset and offline logout retry. The media tests use the shared recordings to exercise the device decoder, audio focus, pause, speed and seek. Tests can play recorded speech on the target device.

## Service behavior

- Email signup and login request a revocable device session with the Android client header. Continue with Google opens the service login page in the system browser. The fixed callback `ai.pazi.tristrflow.android://google/callback` accepts a one-time grant matching the pending state. Only the client with the original verifier can redeem it. The web service owns the Google configuration.
- The encrypted Android Keystore vault holds the session and a short-lived sign-in attempt. Signing out clears the session, draft, selected voice and speech consent. If the device is offline, an encrypted logout-only proof lets the next launch retry revocation.
- The authenticated voice catalogue provides names, recommendation order and reading time multipliers. Account and reader estimates come from the same balance. Previews and reading both use the metered speech endpoint. Generation may consume credits while playback is paused. Stop cancels the pending stream. An insufficient balance leaves the device signed in.
- Reading asks before submitting personal text. Revoke consent in Account. Playback pauses when the app leaves the foreground. Android deletes the temporary audio file’s directory entry immediately after opening the file. The draft stays in memory. Users can begin [account deletion](https://tristr-flow-5iy7.onrender.com/delete-account) from Account.

## Prepare a signed Google Play bundle

An ordinary `bundleRelease` build without signing variables produces an **unsigned** AAB for local validation. Obtain the publisher’s upload key for this package and keep it outside the repository. Use a protected local environment or secret manager to supply the following values. Never commit keystores, passwords or review credentials.

| Variable | Value |
|---|---|
| `TRISTR_UPLOAD_STORE_FILE` | Absolute path to the upload keystore |
| `TRISTR_UPLOAD_STORE_PASSWORD` | Keystore password |
| `TRISTR_UPLOAD_KEY_ALIAS` | Upload key alias |
| `TRISTR_UPLOAD_KEY_PASSWORD` | Upload key password |
| `TRISTR_VERSION_CODE` | Positive integer greater than every prior Play upload for this package |

```sh
./build-for-play.sh
```

The script verifies the local signing certificate of `app/build/outputs/bundle/release/app-release.aab` against the configured upload key. Compare the printed SHA-256 fingerprint with the upload certificate in Play Console. Keep the corresponding R8 mapping file from `app/build/outputs/mapping/release/mapping.txt`. The script makes no store changes.

Follow [Android’s signing guide](https://developer.android.com/studio/publish/app-signing), [Play target API guidance](https://developer.android.com/google/play/requirements/target-sdk) and the [mobile release checklist](../mobile-store/README.md). Verify the signed build on an internal track, including live Google signup and login, cross-device balances, cancellation, permissions, playback and deletion with a disposable account.
