# Local Fork Tooling (`crysper/orca`)

Fast arm64 macOS build, shallow upstream sync, rollback, and local signing helpers.

## One-time local signing (recommended)

Preserves macOS TCC folder permissions across rebuilds:

```sh
./fork/sign-setup.sh
```

Without it, `./fork/build.sh` falls back cleanly to ad-hoc signing.

## Fast local build

```sh
./fork/build.sh                    # build dist/mac-arm64/Orca.app + targeted Vitest
./fork/build.sh --skip-tests       # skip targeted Vitest
./fork/build.sh --force-native     # rebuild macOS native helpers
./fork/build.sh --install          # install to /Applications/Orca.app (backs up existing)
./fork/build.sh --install --refresh-backup
```

Caches `pnpm install`, macOS native helpers, and `out/mobile-web` in `.fork-state/`, skips DMG/zip/x64/typecheck/lint/WSL, and strips `app-update.yml`. Add new patch test paths to `fork/targeted-tests.txt`.

## Upstream catch-up sync

```sh
./fork/sync.sh --dry-run           # show latest upstream tag, changelog, and file overlap
./fork/sync.sh                     # rebase onto latest desktop tag, bump BASE_TAG, build
./fork/sync.sh v1.4.325 --install  # target a specific tag and install after build
./fork/sync.sh --push              # also force-push (--force-with-lease) to origin
```

## Rollback

```sh
./fork/rollback.sh                 # restore /Applications/Orca.backup.app -> /Applications/Orca.app
```
