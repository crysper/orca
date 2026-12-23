#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

STATE_DIR="$REPO_ROOT/.fork-state"
SIGN_IDENTITY_NAME="Orca Local Fork"
APP_OUT_PATH="$REPO_ROOT/dist/mac-arm64/Orca.app"
INSTALL_TARGET="/Applications/Orca.app"
BACKUP_TARGET="/Applications/Orca.backup.app"

SKIP_TESTS=0
FORCE_NATIVE=0
DO_INSTALL=0
REFRESH_BACKUP=0

usage() {
  cat <<EOF
Usage: ./fork/build.sh [options]

Fast local arm64 macOS build for the Orca fork.

Options:
  --skip-tests       Skip targeted Vitest tests from fork/targeted-tests.txt
  --force-native     Force rebuilding macOS native helpers
  --install          Install built Orca.app into /Applications/Orca.app
  --refresh-backup   With --install, overwrite /Applications/Orca.backup.app
  -h, --help         Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-tests) SKIP_TESTS=1 ;;
    --force-native) FORCE_NATIVE=1 ;;
    --install) DO_INSTALL=1 ;;
    --refresh-backup) REFRESH_BACKUP=1 ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: fork/build.sh targets macOS (Darwin)." >&2
  exit 1
fi

if [[ "$(uname -m)" != "arm64" ]]; then
  echo "[fork/build] warning: expected arm64 host, detected $(uname -m)" >&2
fi

mkdir -p "$STATE_DIR"
START_SECONDS=$SECONDS
log() { echo "[fork/build] $*"; }

# Work around pnpm 10 -> pnpm 12 manage-package-manager-versions ENOEXEC on shebang-less shims.
if ! pnpm --version >/dev/null 2>&1; then
  WANT_PNPM_VER="$(node -p "(require('./package.json').packageManager || '').replace(/^pnpm@([^+]+).*/, '\$1')" 2>/dev/null || true)"
  PNPM_MJS="$HOME/Library/pnpm/.tools/pnpm/${WANT_PNPM_VER}/node_modules/pnpm/bin/pnpm.mjs"
  if [[ -n "$WANT_PNPM_VER" && -f "$PNPM_MJS" ]]; then
    mkdir -p "$STATE_DIR/bin"
    cat > "$STATE_DIR/bin/pnpm" <<EOF
#!/usr/bin/env bash
exec node "${PNPM_MJS}" "\$@"
EOF
    chmod +x "$STATE_DIR/bin/pnpm"
    export PATH="$STATE_DIR/bin:$PATH"
    log "Using pnpm ${WANT_PNPM_VER} via ${PNPM_MJS}"
  else
    export npm_config_manage_package_manager_versions=false
    log "Disabled pnpm packageManager auto-switch (manage_package_manager_versions=false)"
  fi
fi

# 1. Dependencies: install only if node_modules missing or pnpm-lock.yaml changed.
LOCK_HASH="$(shasum -a 256 "$REPO_ROOT/pnpm-lock.yaml" | awk '{print $1}')"
SAVED_LOCK_HASH=""
[[ -f "$STATE_DIR/pnpm-lock.sha256" ]] && SAVED_LOCK_HASH="$(cat "$STATE_DIR/pnpm-lock.sha256")"

if [[ ! -d "$REPO_ROOT/node_modules" || "$LOCK_HASH" != "$SAVED_LOCK_HASH" ]]; then
  log "Installing dependencies (pnpm install --frozen-lockfile)..."
  pnpm install --frozen-lockfile
  printf '%s\n' "$LOCK_HASH" > "$STATE_DIR/pnpm-lock.sha256"
else
  log "Skipping pnpm install (pnpm-lock.yaml unchanged)."
fi

# 2. Native helpers: reuse cached macOS helpers when native/ is unchanged.
NATIVE_HASH="$(
  find "$REPO_ROOT/native" -type f \
    ! -path '*/.build/*' \
    ! -path '*/target/*' \
    ! -name '.DS_Store' \
    | LC_ALL=C sort \
    | xargs shasum -a 256 \
    | shasum -a 256 \
    | awk '{print $1}'
)"
SAVED_NATIVE_HASH=""
[[ -f "$STATE_DIR/native.sha256" ]] && SAVED_NATIVE_HASH="$(cat "$STATE_DIR/native.sha256")"

CACHED_NATIVE_OUTPUTS=(
  "native/computer-use-macos/.build/release/orca-computer-use-macos"
  "native/computer-use-macos/.build/release/Orca Computer Use.app/Contents/MacOS/orca-computer-use-macos"
  "native/keyboard-layout-macos/.build/release/orca-keyboard-layout"
  "native/menu-bar-macos/.build/release/Orca Menu Bar.app/Contents/MacOS/orca-menu-bar"
  "native/notification-status-macos/.build/release/orca-notification-status"
  "native/process-footprint-macos/.build/release/orca-process-footprint"
  "native/socket-owner-macos/.build/release/orca-socket-owner"
  "native/worktree-cow-clone/.build/orca-worktree-cow-clone"
)

ALL_NATIVE_CACHED=1
for rel in "${CACHED_NATIVE_OUTPUTS[@]}"; do
  if [[ ! -e "$REPO_ROOT/$rel" ]]; then
    ALL_NATIVE_CACHED=0
    break
  fi
done

swift_major_version() {
  local dev_dir="${1:-}"
  local out=""
  if [[ -n "$dev_dir" ]]; then
    out="$(DEVELOPER_DIR="$dev_dir" swift --version </dev/null 2>/dev/null | head -n 1 || true)"
  else
    out="$(swift --version </dev/null 2>/dev/null | head -n 1 || true)"
  fi
  printf '%s' "$out" | sed -nE 's/.*Swift version ([0-9]+)\..*/\1/p'
}

seed_swift_helpers_from_app() {
  local src_app="$1"
  [[ -d "$src_app/Contents/Resources/Orca Computer Use.app" ]] || return 1
  [[ -d "$src_app/Contents/Resources/Orca Menu Bar.app" ]] || return 1
  [[ -x "$src_app/Contents/MacOS/orca-keyboard-layout" ]] || return 1
  [[ -x "$src_app/Contents/MacOS/orca-notification-status" ]] || return 1
  [[ -x "$src_app/Contents/MacOS/orca-process-footprint" ]] || return 1
  [[ -x "$src_app/Contents/MacOS/orca-socket-owner" ]] || return 1

  mkdir -p \
    "$REPO_ROOT/native/computer-use-macos/.build/release" \
    "$REPO_ROOT/native/keyboard-layout-macos/.build/release" \
    "$REPO_ROOT/native/menu-bar-macos/.build/release" \
    "$REPO_ROOT/native/notification-status-macos/.build/release" \
    "$REPO_ROOT/native/process-footprint-macos/.build/release" \
    "$REPO_ROOT/native/socket-owner-macos/.build/release"

  rm -rf "$REPO_ROOT/native/computer-use-macos/.build/release/Orca Computer Use.app"
  ditto "$src_app/Contents/Resources/Orca Computer Use.app" \
    "$REPO_ROOT/native/computer-use-macos/.build/release/Orca Computer Use.app"
  cp -f "$src_app/Contents/Resources/Orca Computer Use.app/Contents/MacOS/orca-computer-use-macos" \
    "$REPO_ROOT/native/computer-use-macos/.build/release/orca-computer-use-macos"

  rm -rf "$REPO_ROOT/native/menu-bar-macos/.build/release/Orca Menu Bar.app"
  ditto "$src_app/Contents/Resources/Orca Menu Bar.app" \
    "$REPO_ROOT/native/menu-bar-macos/.build/release/Orca Menu Bar.app"

  cp -f "$src_app/Contents/MacOS/orca-keyboard-layout" \
    "$REPO_ROOT/native/keyboard-layout-macos/.build/release/orca-keyboard-layout"
  cp -f "$src_app/Contents/MacOS/orca-notification-status" \
    "$REPO_ROOT/native/notification-status-macos/.build/release/orca-notification-status"
  cp -f "$src_app/Contents/MacOS/orca-process-footprint" \
    "$REPO_ROOT/native/process-footprint-macos/.build/release/orca-process-footprint"
  cp -f "$src_app/Contents/MacOS/orca-socket-owner" \
    "$REPO_ROOT/native/socket-owner-macos/.build/release/orca-socket-owner"
  return 0
}

if [[ "$FORCE_NATIVE" -eq 0 && "$ALL_NATIVE_CACHED" -eq 1 && "$NATIVE_HASH" == "$SAVED_NATIVE_HASH" ]]; then
  export ORCA_REUSE_MACOS_NATIVE_HELPERS=1
  log "Reusing cached macOS native helpers (ORCA_REUSE_MACOS_NATIVE_HELPERS=1)."
else
  unset ORCA_REUSE_MACOS_NATIVE_HELPERS || true
  SWIFT_MAJOR="$(swift_major_version)"
  if [[ -z "$SWIFT_MAJOR" || "$SWIFT_MAJOR" -lt 6 ]]; then
    if [[ -d "/Applications/Xcode.app/Contents/Developer" ]]; then
      XCODE_SWIFT_MAJOR="$(swift_major_version "/Applications/Xcode.app/Contents/Developer")"
      if [[ -n "$XCODE_SWIFT_MAJOR" && "$XCODE_SWIFT_MAJOR" -ge 6 ]]; then
        export DEVELOPER_DIR="/Applications/Xcode.app/Contents/Developer"
        SWIFT_MAJOR="$XCODE_SWIFT_MAJOR"
        log "Using Xcode Swift ${SWIFT_MAJOR}.x via DEVELOPER_DIR=${DEVELOPER_DIR}"
      fi
    fi
  fi

  if [[ -n "$SWIFT_MAJOR" && "$SWIFT_MAJOR" -ge 6 ]]; then
    log "Building macOS native helpers (pnpm run build:native)..."
    pnpm run build:native
    printf '%s\n' "$NATIVE_HASH" > "$STATE_DIR/native.sha256"
  else
    SEED_APP=""
    for candidate in "$BACKUP_TARGET" "$INSTALL_TARGET"; do
      if [[ -d "$candidate" ]] && seed_swift_helpers_from_app "$candidate"; then
        SEED_APP="$candidate"
        break
      fi
    done
    if [[ -n "$SEED_APP" ]]; then
      log "Swift 6+ unavailable (found Swift ${SWIFT_MAJOR:-none}; run 'sudo xcodebuild -license accept' to compile Swift helpers from source)."
      log "Seeded macOS Swift helpers from ${SEED_APP} and building worktree-cow-clone..."
      pnpm run build:worktree-cow-clone
      export ORCA_REUSE_MACOS_NATIVE_HELPERS=1
      printf '%s\n' "$NATIVE_HASH" > "$STATE_DIR/native.sha256"
    else
      echo "error: Swift 6+ is required to compile macOS native helpers (found Swift ${SWIFT_MAJOR:-none}), and no installed Orca.app was found to seed from." >&2
      echo "Run 'sudo xcodebuild -license accept' (with Xcode installed) or install Swift 6+." >&2
      exit 1
    fi
  fi
fi

# 3. Fast JS build only (skip repo typecheck, oxlint, ratchets, build:wsl-guest).
log "Building JS bundles (CLI, electron-vite parallel, web client manifest)..."
pnpm run build:cli
pnpm run build:electron-vite:parallel
pnpm run verify:built-skills-cli
pnpm run build:web-from-renderer:manifest

# electron-builder's beforePack requires out/mobile-web/manifest.json.
# Reuse cached bundle or seed from installed Orca.app to skip mobile/node_modules; fall back to building.
PKG_VERSION="$(node -p "require('./package.json').version")"
if [[ -f "$REPO_ROOT/out/mobile-web/manifest.json" ]]; then
  log "Reusing cached out/mobile-web bundle."
else
  MOBILE_SEEDED=0
  for candidate in "$BACKUP_TARGET" "$INSTALL_TARGET"; do
    SEED_MOBILE_DIR="$candidate/Contents/Resources/app.asar.unpacked/out/mobile-web"
    if [[ -f "$SEED_MOBILE_DIR/manifest.json" ]]; then
      log "Seeding out/mobile-web from ${candidate} (skipping mobile/ build)..."
      mkdir -p "$REPO_ROOT/out"
      rm -rf "$REPO_ROOT/out/mobile-web"
      ditto "$SEED_MOBILE_DIR" "$REPO_ROOT/out/mobile-web"
      MOBILE_SEEDED=1
      break
    fi
  done
  if [[ "$MOBILE_SEEDED" -eq 0 ]]; then
    log "Building mobile-web bundle (no installed Orca.app found to seed from)..."
    [[ -d "$REPO_ROOT/mobile/node_modules" ]] || pnpm -C mobile install --frozen-lockfile
    pnpm run build:mobile-web
  fi
fi

# 4. Targeted Vitest tests (run before switching native addons to Electron ABI).
if [[ "$SKIP_TESTS" -eq 0 && -f "$REPO_ROOT/fork/targeted-tests.txt" ]]; then
  TEST_PATHS=()
  while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
    line="${raw_line%%#*}"
    line="$(printf '%s' "$line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
    [[ -z "$line" ]] && continue
    if [[ -e "$REPO_ROOT/$line" ]]; then
      TEST_PATHS+=("$line")
    else
      log "warning: skipping missing targeted test path: $line"
    fi
  done < "$REPO_ROOT/fork/targeted-tests.txt"

  if [[ "${#TEST_PATHS[@]}" -gt 0 ]]; then
    log "Running ${#TEST_PATHS[@]} targeted Vitest file(s)..."
    ORCA_BACKGROUND_LAUNCH=1 pnpm exec vitest run --config config/vitest.config.ts --maxWorkers=2 "${TEST_PATHS[@]}"
  else
    log "No targeted test paths found in fork/targeted-tests.txt; skipping Vitest."
  fi
elif [[ "$SKIP_TESTS" -eq 1 ]]; then
  log "Skipping targeted tests (--skip-tests)."
fi

# 5. Ensure Electron native runtime matches Electron ABI.
log "Ensuring Electron native runtime..."
pnpm run ensure:electron-runtime

# 6. Package unpacked arm64 app only (no DMG, no zip, no x64).
BUILD_COMMIT="${ORCA_BUILD_COMMIT:-$(git rev-parse --short=12 HEAD)}"
TIMESTAMP_MS="$(node -p "Date.now()")"
if [[ "$PKG_VERSION" == *-* ]]; then
  DEFAULT_LOCAL_VERSION="${PKG_VERSION}.local.${TIMESTAMP_MS}.${BUILD_COMMIT}"
else
  DEFAULT_LOCAL_VERSION="${PKG_VERSION}-local.${TIMESTAMP_MS}.${BUILD_COMMIT}"
fi
LOCAL_VERSION="${ORCA_LOCAL_BUILD_VERSION:-$DEFAULT_LOCAL_VERSION}"

SIGN_IDENTITY="-"
if security find-identity -v -p codesigning 2>/dev/null | grep -Fq "\"${SIGN_IDENTITY_NAME}\""; then
  SIGN_IDENTITY="$SIGN_IDENTITY_NAME"
fi

log "Packaging unpacked arm64 app (version ${LOCAL_VERSION})..."
if [[ "$SIGN_IDENTITY" != "-" ]]; then
  CSC_NAME="$SIGN_IDENTITY" \
  ORCA_BUILD_COMMIT="$BUILD_COMMIT" \
  ORCA_LOCAL_BUILD_VERSION="$LOCAL_VERSION" \
  pnpm exec electron-builder --config config/electron-builder.config.cjs --mac dir --arm64
else
  CSC_IDENTITY_AUTO_DISCOVERY=false \
  ORCA_BUILD_COMMIT="$BUILD_COMMIT" \
  ORCA_LOCAL_BUILD_VERSION="$LOCAL_VERSION" \
  pnpm exec electron-builder --config config/electron-builder.config.cjs --mac dir --arm64
fi

if [[ ! -d "$APP_OUT_PATH" ]]; then
  echo "error: expected built app at $APP_OUT_PATH" >&2
  exit 1
fi

# 7. Strip app-update.yml so official auto-updater never overwrites the fork.
UPDATE_YML="$APP_OUT_PATH/Contents/Resources/app-update.yml"
if [[ -f "$UPDATE_YML" ]]; then
  rm -f "$UPDATE_YML"
  log "Stripped Contents/Resources/app-update.yml."
else
  log "Contents/Resources/app-update.yml not present (already clean)."
fi

# 8. Code-sign the built .app (re-seals after stripping app-update.yml).
if [[ "$SIGN_IDENTITY" != "-" ]]; then
  log "Signing app with keychain identity \"${SIGN_IDENTITY}\"..."
  codesign --force --deep --sign "$SIGN_IDENTITY" "$APP_OUT_PATH"
else
  log "No \"${SIGN_IDENTITY_NAME}\" identity found; ad-hoc signing (run ./fork/sign-setup.sh for persistent TCC permissions)..."
  codesign --force --deep --sign - "$APP_OUT_PATH"
fi

# 9. Optional install to /Applications/Orca.app with automatic backup.
if [[ "$DO_INSTALL" -eq 1 ]]; then
  if [[ -d "$INSTALL_TARGET" ]]; then
    if [[ ! -d "$BACKUP_TARGET" || "$REFRESH_BACKUP" -eq 1 ]]; then
      log "Backing up ${INSTALL_TARGET} -> ${BACKUP_TARGET}..."
      rm -rf "${BACKUP_TARGET}.tmp"
      ditto "$INSTALL_TARGET" "${BACKUP_TARGET}.tmp"
      rm -rf "$BACKUP_TARGET"
      mv "${BACKUP_TARGET}.tmp" "$BACKUP_TARGET"
    else
      log "Keeping existing backup at ${BACKUP_TARGET} (pass --refresh-backup to overwrite)."
    fi
  fi

  STAGING_TARGET="${INSTALL_TARGET}.new"
  OLD_TARGET="${INSTALL_TARGET}.old"
  log "Installing ${APP_OUT_PATH} -> ${INSTALL_TARGET}..."
  rm -rf "$STAGING_TARGET" "$OLD_TARGET"
  ditto "$APP_OUT_PATH" "$STAGING_TARGET"
  if [[ -d "$INSTALL_TARGET" ]]; then
    mv "$INSTALL_TARGET" "$OLD_TARGET"
  fi
  mv "$STAGING_TARGET" "$INSTALL_TARGET"
  rm -rf "$OLD_TARGET"

  log "Installed to ${INSTALL_TARGET}."
  echo ""
  echo "To launch the new build, quit Orca and run:"
  echo "  open -a Orca"
fi

ELAPSED=$((SECONDS - START_SECONDS))
log "Built app: ${APP_OUT_PATH}"
log "Total elapsed: ${ELAPSED}s"
