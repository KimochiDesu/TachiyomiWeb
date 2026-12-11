# Releasing

A release is the server zip (website, server, extension runner, Docker files) and the Android app, attached
to a GitHub release with `release/NOTES.md` as its text.

## On GitHub (recommended)

1. Put the new version in `package.json` and the notes in `release/NOTES.md`, and commit.
2. Tag the commit and push the tag:

   ```powershell
   git tag v1.2.3
   git push origin v1.2.3
   ```

`.github/workflows/release.yml` then builds everything on GitHub and publishes the release. It stops if the
tag and `package.json` disagree.

### One-time setup: the signing key

The app must be signed with the same key as every earlier release, or phones refuse to update it. The key
lives only in `apps/android/signing/` on your computer (it is not in the repository): back that folder up.
GitHub gets it as two repository secrets (Settings → Secrets and variables → Actions → New repository secret):

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `apps/android/signing/release.jks`, base64-encoded |
| `ANDROID_KEYSTORE_PROPERTIES` | the whole text of `apps/android/signing/keystore.properties` |

To copy the first one to the clipboard:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("apps\android\signing\release.jks")) | Set-Clipboard
```

and the second:

```powershell
Get-Content apps\android\signing\keystore.properties -Raw | Set-Clipboard
```

Without them the workflow stops before building: a release build never makes a new key.

## On your computer

```powershell
node scripts/release.mjs --publish
```

builds everything (it needs the tools in `.tools/`: `npm run build:runner` and
`node apps/android/setup-sdk.mjs` once) and publishes release `v<version>` with the GitHub sign-in Git
already has. Without `--publish` it only builds into `release/out/`.
