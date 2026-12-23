#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

BASE_TAG_FILE="$REPO_ROOT/fork/BASE_TAG"
DRY_RUN=0
DO_PUSH=0
TARGET_TAG=""
BUILD_ARGS=()

usage() {
  cat <<EOF
Usage: ./fork/sync.sh [target-tag] [options]

Shallow-clone friendly upstream catch-up script for the Orca fork.

Options:
  --dry-run      Fetch target tag, print changelog summary and file overlap, then exit
  --install      Pass --install to ./fork/build.sh after a clean rebase
  --skip-tests   Pass --skip-tests to ./fork/build.sh after a clean rebase
  --push         Force-push (--force-with-lease) current branch to origin after build
  -h, --help     Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --install) BUILD_ARGS+=("--install") ;;
    --skip-tests) BUILD_ARGS+=("--skip-tests") ;;
    --push) DO_PUSH=1 ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [[ -n "$TARGET_TAG" ]]; then
        echo "error: unexpected argument: $1" >&2
        usage >&2
        exit 1
      fi
      TARGET_TAG="$1"
      ;;
  esac
  shift
done

if [[ ! -f "$BASE_TAG_FILE" ]]; then
  echo "error: missing $BASE_TAG_FILE" >&2
  exit 1
fi

OLD_TAG="$(tr -d '[:space:]' < "$BASE_TAG_FILE")"
CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
log() { echo "[fork/sync] $*"; }

if [[ "$DRY_RUN" -eq 0 && -n "$(git status --porcelain)" ]]; then
  echo "error: working tree is not clean; commit or stash changes before syncing." >&2
  exit 1
fi

if [[ -z "$TARGET_TAG" ]]; then
  log "Querying latest desktop release tag from upstream..."
  TARGET_TAG="$(
    git ls-remote --tags --refs upstream 'refs/tags/v*' \
      | awk '{print $2}' \
      | sed 's|^refs/tags/||' \
      | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' \
      | sed 's/^v//' \
      | sort -t. -k1,1n -k2,2n -k3,3n \
      | tail -n 1 \
      | sed 's/^/v/'
  )"
  if [[ -z "$TARGET_TAG" ]]; then
    echo "error: could not resolve a desktop release tag from upstream." >&2
    exit 1
  fi
fi

log "Current base tag : ${OLD_TAG}"
log "Target tag       : ${TARGET_TAG}"
log "Current branch   : ${CURRENT_BRANCH}"

if ! git rev-parse --verify "refs/tags/${OLD_TAG}^{commit}" >/dev/null 2>&1; then
  log "Fetching base tag ${OLD_TAG} shallowly..."
  git fetch --no-tags upstream "refs/tags/${OLD_TAG}:refs/tags/${OLD_TAG}" --depth=50
fi

if [[ "$TARGET_TAG" != "$OLD_TAG" ]]; then
  if ! git rev-parse --verify "refs/tags/${TARGET_TAG}^{commit}" >/dev/null 2>&1; then
    log "Fetching target tag ${TARGET_TAG} shallowly..."
    git fetch --no-tags upstream "refs/tags/${TARGET_TAG}:refs/tags/${TARGET_TAG}" --depth=50
  fi
fi

if [[ "$OLD_TAG" == "$TARGET_TAG" ]]; then
  log "Already up to date at ${OLD_TAG}."
  FORK_FILES="$(git diff --name-only "${OLD_TAG}..HEAD" | LC_ALL=C sort)"
  FORK_COUNT="$(printf '%s\n' "$FORK_FILES" | grep -c . || true)"
  log "Fork-modified files since ${OLD_TAG}: ${FORK_COUNT}"
  exit 0
fi

COMMIT_COUNT="$(git rev-list --count "${OLD_TAG}..${TARGET_TAG}")"
echo ""
log "Upstream changelog (${OLD_TAG}..${TARGET_TAG}, ${COMMIT_COUNT} commits; showing up to 40):"
git log --oneline "${OLD_TAG}..${TARGET_TAG}" | head -n 40

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

git diff --name-only "${OLD_TAG}..${TARGET_TAG}" | LC_ALL=C sort -u > "$TMP_DIR/upstream-files.txt"
git diff --name-only "${OLD_TAG}..HEAD" | LC_ALL=C sort -u > "$TMP_DIR/fork-files.txt"
comm -12 "$TMP_DIR/upstream-files.txt" "$TMP_DIR/fork-files.txt" > "$TMP_DIR/overlap.txt"

OVERLAP_COUNT="$(wc -l < "$TMP_DIR/overlap.txt" | tr -d ' ')"
echo ""
log "File overlap between upstream (${OLD_TAG}..${TARGET_TAG}) and fork (${OLD_TAG}..HEAD): ${OVERLAP_COUNT}"
if [[ "$OVERLAP_COUNT" -gt 0 ]]; then
  sed 's/^/  /' "$TMP_DIR/overlap.txt"
else
  echo "  (none)"
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo ""
  log "Dry run complete."
  exit 0
fi

echo ""
log "Rebasing ${CURRENT_BRANCH} onto ${TARGET_TAG} (from ${OLD_TAG})..."
if ! git rebase --onto "$TARGET_TAG" "$OLD_TAG"; then
  echo "" >&2
  echo "[fork/sync] Rebase paused due to merge conflicts in:" >&2
  git diff --name-only --diff-filter=U | sed 's/^/  /' >&2
  echo "" >&2
  echo "Resolve conflicts, then run:" >&2
  echo "  git add <files> && git rebase --continue" >&2
  echo "  printf '%s\\n' '${TARGET_TAG}' > fork/BASE_TAG && git add fork/BASE_TAG && git commit -m 'chore(fork): bump BASE_TAG to ${TARGET_TAG}'" >&2
  echo "  ./fork/build.sh" >&2
  echo "Or abort with:" >&2
  echo "  git rebase --abort" >&2
  exit 1
fi

printf '%s\n' "$TARGET_TAG" > "$BASE_TAG_FILE"
git add "$BASE_TAG_FILE"
git commit -m "chore(fork): bump BASE_TAG to ${TARGET_TAG}"

echo ""
log "Running ./fork/build.sh ${BUILD_ARGS[*]:-}..."
"$REPO_ROOT/fork/build.sh" "${BUILD_ARGS[@]}"

echo ""
if [[ "$DO_PUSH" -eq 1 ]]; then
  log "Pushing ${CURRENT_BRANCH} to origin (--force-with-lease)..."
  git push origin "$CURRENT_BRANCH" --force-with-lease
else
  log "Sync and build succeeded. Push when ready with:"
  echo "  git push origin ${CURRENT_BRANCH} --force-with-lease"
fi
