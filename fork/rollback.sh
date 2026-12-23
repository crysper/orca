#!/usr/bin/env bash
set -euo pipefail

INSTALL_TARGET="/Applications/Orca.app"
BACKUP_TARGET="/Applications/Orca.backup.app"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: fork/rollback.sh is only supported on macOS." >&2
  exit 1
fi

if [[ ! -d "$BACKUP_TARGET" ]]; then
  echo "error: backup not found at ${BACKUP_TARGET}; refusing to modify ${INSTALL_TARGET}." >&2
  exit 1
fi

STAGING_TARGET="${INSTALL_TARGET}.restore"
OLD_TARGET="${INSTALL_TARGET}.old"

echo "[fork/rollback] Restoring ${BACKUP_TARGET} -> ${INSTALL_TARGET}..."
rm -rf "$STAGING_TARGET" "$OLD_TARGET"
ditto "$BACKUP_TARGET" "$STAGING_TARGET"
if [[ -d "$INSTALL_TARGET" ]]; then
  mv "$INSTALL_TARGET" "$OLD_TARGET"
fi
mv "$STAGING_TARGET" "$INSTALL_TARGET"
rm -rf "$OLD_TARGET"

echo "[fork/rollback] Restored ${INSTALL_TARGET} (backup preserved at ${BACKUP_TARGET})."
echo ""
echo "Quit Orca if running, then launch with:"
echo "  open -a Orca"
