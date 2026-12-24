# Tristr Flow mobile store submissions

The English listing text is in [ios/en-US](ios/en-US) and [android/en-US](android/en-US). Each filename maps to a public store field. Copy the contents as plain text. The [Apple review notes](ios/review-notes.txt) and [Google review notes](android/review-notes.txt) belong only in the consoles’ private review sections. These files do not upload builds or change listings.

| Field | App Store Connect | Google Play Console |
|---|---|---|
| App identifier | `ai.pazi.tristrflow.ios` | `ai.pazi.tristrflow.android` |
| Platform | iOS 17 and later, iPhone and iPad | Android 8 and later, minimum API 26, target API 36 |
| Build source | [XcodeGen project](../ios/project.yml) | [Gradle module](../android/app/build.gradle) |
| Suggested category | Productivity | Productivity |
| Listing fields | Name, subtitle, description, keywords, support URL, privacy URL | Title, short description, full description |

Use the [support page](https://tristr-flow-5iy7.onrender.com/help), [privacy policy](https://tristr-flow-5iy7.onrender.com/privacy), [terms of service](https://tristr-flow-5iy7.onrender.com/terms) and [account deletion page](https://tristr-flow-5iy7.onrender.com/delete-account). Enter the deletion URL in Play Console’s Data safety form. Confirm delivery to [Tristr Flow support](mailto:tristr-flow-14@me.pazi.ai) before using it as the public contact.

## Before uploading

- [ ] Resolve the [privacy, account and payments checks](PRIVACY.md). Verify the public URLs on a signed-out phone. The support page should cover mobile audio, account access and deletion.
- [ ] Check the production service with each signed build. Create a fresh account, sign out, sign in again and reopen the app. Test Google and password separately, including canceling Google sign-in. Verify that both devices show one account balance after a preview and a reading. Test an empty balance and a network interruption.
- [ ] Give each store a separate, reusable email and password review account with sufficient credits. Verify access from a fresh device without an expiring code, geographic restriction or purchase. Enter credentials only in App Review Information and Play Console App access. Confirm the instructions match the release screens and keep the service available during review. See [Apple 2.1](https://developer.apple.com/app-store/review/guidelines/#app-completeness) and [Google review access](https://support.google.com/googleplay/android-developer/answer/15748846?hl=en).
- [ ] Capture each app’s actual reader, voice picker and editor using the original ferry passage in the review notes. Exclude real customer data. Show the mobile UI without desktop controls. Complete age ratings, audience, content rights, advertising and regional availability using the final build and publisher decisions.

## iPhone and iPad

- [ ] Match the organization’s app record to the bundle ID. Give the upload a unique build number, regenerate the project and follow the [iOS archive instructions](../ios/README.md#distribute-to-customers). Validate the Release archive and check that test fixtures and development endpoints are excluded. Confirm signing, export compliance and the App Store icon.
- [ ] Install the processed build through TestFlight. Check highlighting, tapping a buffered word, playback with the screen locked, interruptions and resume. Test both iPhone and iPad.
- [ ] Provide the required iPhone and 13-inch iPad screenshots using the current [screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/). Check [name and subtitle limits](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information/) and [description and keyword limits](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/). Set the verified rights holder, review contact and release timing before submission.

## Android

- [ ] Verify the package, [target API](https://developer.android.com/google/play/requirements/target-sdk) and a unique increasing version code. Use the organization’s upload key and Play App Signing. Upload the signed release AAB to internal testing. Keep keys, signing values and review credentials outside this repository.
- [ ] Install from Google Play on a phone. Check that the browser returns to the app after Google sign-in and that a canceled attempt can be retried. Test playback, pausing, a speed change, switching apps and returning. Advertise foreground playback only. Check tablet layouts if distributing to tablets.
- [ ] Supply a 512 × 512 icon, 1024 × 500 feature graphic and at least two phone screenshots. Use [Google Play asset specifications](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en) and [listing field limits](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en-EN). Review pre-launch results and complete any testing requirements shown for this developer account before requesting production access.
