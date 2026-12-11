#!/bin/bash
set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/lib-package-channel.sh"
source "${SCRIPT_DIR}/lib-release-cohort.sh"

# Script to publish all composableai packages to NPM
# Usage: publish-all-packages.sh --ref <ref> --release-type <type> --bump-type <type> [--dry-run [true|false]]
#   --ref: Git reference (main for dev builds, release/X.Y for releases, e.g. release/1.4)
#   --release-type: Release type (release, snapshot). Release creates stable versions, snapshot creates dev versions.
#   --bump-type: Bump type (minor, patch, keep). How to change the version.
#   --dry-run: Optional flag for dry run mode (value can be true, false, or omitted which means true)

# =============================================================================
# Functions
# =============================================================================

workspace_package_dirs() {
  local repo_root
  repo_root="$(git rev-parse --show-toplevel)"

  # Use pnpm workspace filtering so pnpm-workspace.yaml exclusions are authoritative.
  # Published scope: all packages/* + libraries/jst. Libraries/koa-stack/* are
  # published by a separate workflow (different release cadence).
  pnpm -r --filter "./packages/**" --filter "./libraries/jst" exec pwd | while IFS= read -r pkg_dir; do
    case "$pkg_dir" in
      "${repo_root}"/packages/*|"${repo_root}"/libraries/jst)
        [ -f "${pkg_dir}/package.json" ] && printf '%s\n' "$pkg_dir"
        ;;
    esac
  done
}

update_package_versions() {
  echo "=== Updating composableai package versions ==="

  if [ -n "${VERSION_OVERRIDE:-}" ]; then
    new_version="$VERSION_OVERRIDE"
    echo "Using prepared package version ${new_version}"
  else
    # Get current version and strip any existing -dev* suffix to get base version
    current_version=$(npm pkg get version | tr -d '"')
    base_version="${current_version%%-dev*}"

    # Apply bump if needed (for both snapshot and release)
    if [ "$BUMP_TYPE" = "minor" ]; then
      # Bump minor version: X.Y.Z -> X.(Y+1).0
      IFS='.' read -r major minor patch <<< "$base_version"
      base_version="${major}.$((minor + 1)).0"
      echo "Bumped minor version to ${base_version}"
    elif [ "$BUMP_TYPE" = "patch" ]; then
      # Bump patch version: X.Y.Z -> X.Y.(Z+1)
      IFS='.' read -r major minor patch <<< "$base_version"
      base_version="${major}.${minor}.$((patch + 1))"
      echo "Bumped patch version to ${base_version}"
    fi

    if [ "$RELEASE_TYPE" = "snapshot" ]; then
      # Snapshot: create dev version with date/time stamp
      date_part=$(date -u +"%Y%m%d")
      time_part=$(date -u +"%H%M%SZ")
      new_version="${base_version}-dev.${date_part}.${time_part}"
      echo "Generating new snapshot version ${new_version}"
    else
      # Release: use base version as-is
      new_version="${base_version}"
      echo "Updating to release version ${new_version}"
    fi
  fi

  # Update root package.json
  npm version "${new_version}" --no-git-tag-version --allow-same-version --workspaces=false

  # Update all workspace packages (excluding llumiverse and libraries/koa-stack/*)
  pnpm -r --filter "./packages/**" --filter "./libraries/jst" exec npm version "${new_version}" --no-git-tag-version --allow-same-version

  # Stamp the source commit so a published @vertesia version can be mapped back to its
  # composableai source. `pnpm publish` (unlike `npm publish`) does not set `gitHead`, so
  # without this a consumer of the published SDK has no precise way to fetch the source that
  # matches the installed version. HEAD is the committed source the package is built from;
  # the version bump above is intentionally uncommitted and is just a label.
  git_head="$source_sha"
  echo "Stamping gitHead ${git_head} on all packages"
  npm pkg set gitHead="${git_head}" --workspaces=false
  npm pkg set "releaseIdentity=$RELEASE_IDENTITY" --json --workspaces=false
  pnpm -r --filter "./packages/**" --filter "./libraries/jst" exec npm pkg set gitHead="${git_head}"
  pnpm -r --filter "./packages/**" --filter "./libraries/jst" exec npm pkg set "releaseIdentity=$RELEASE_IDENTITY" --json
}

create_plugin_published() {
  [[ " ${PUBLISHED_PACKAGES} " == *" @vertesia/create-plugin "* ]]
}

publish_packages() {
  echo "=== Publishing composableai packages ==="

  local create_plugin_dir="" cli_dir="" pkg_name
  while IFS= read -r pkg_dir; do
    pkg_name=$(basename "$pkg_dir")
    if [ "$pkg_name" = "create-plugin" ]; then
      create_plugin_dir="$pkg_dir"
      continue
    fi
    if [ "$pkg_name" = "cli" ]; then
      cli_dir="$pkg_dir"
      continue
    fi
    publish_package "$pkg_dir"
  done < <(workspace_package_dirs)

  # create-plugin is the cohort manifest: its templateVersions map points to the
  # exact package versions appgen consumes. Publish it last, and only after every
  # dependency succeeded, so its track tag never advertises an incomplete cohort.
  # The CLI depends on create-plugin at this exact version, so it follows it: a
  # partial release never publishes a CLI that npm cannot install.
  if [ -z "${PUBLISH_FAILURES// /}" ] && [ -n "$create_plugin_dir" ]; then
    publish_package "$create_plugin_dir"
    if [ -z "${PUBLISH_FAILURES// /}" ] && [ -n "$cli_dir" ]; then
      publish_package "$cli_dir"
    fi
  elif [ -z "$create_plugin_dir" ]; then
    PUBLISH_FAILURES="${PUBLISH_FAILURES} create-plugin-missing"
  fi
}

publish_package() {
  local pkg_dir="$1"
  local pkg_name pkg_version package_os package_cpu
  local -a publish_command publish_args
  pkg_name=$(basename "$pkg_dir")
  cd "$pkg_dir"

  pkg_version=$(npm pkg get version | tr -d '"')
  package_os=$(node -p "require('./package.json').os?.[0] || ''")
  package_cpu=$(node -p "require('./package.json').cpu?.[0] || ''")

  # Fail if npm_tag is not set (safety check to prevent publishing without explicit tag)
  if [ -z "$npm_tag" ]; then
    echo "Error: npm_tag is not set. This indicates an invalid ref/version-type combination."
    exit 1
  fi

  echo "Publishing @vertesia/${pkg_name}@${pkg_version} with tag ${npm_tag}"

  # Published versions are immutable. Verify the recorded source before skipping a retry.
  if [ "$DRY_RUN" = "false" ]; then
    local ownership=0
    check_npm_identity "@vertesia/${pkg_name}" "$pkg_version" || ownership=$?
    if [[ "$ownership" != "1" ]]; then
      if [[ "$ownership" == "0" ]]; then
        PUBLISHED_PACKAGES="${PUBLISHED_PACKAGES} @vertesia/${pkg_name}"
      else
        PUBLISH_FAILURES="${PUBLISH_FAILURES} @vertesia/${pkg_name}"
      fi
      cd "$(git rev-parse --show-toplevel)"
      return
    fi
  fi

  # Publish. Don't let one package's failure (e.g. a new package whose npm OIDC
  # trusted-publisher isn't configured yet) abort the whole run and strand the
  # packages after it in the loop. Collect failures and report at the end; the
  # caller fails the run so the gap is visible, but every package is attempted.
  publish_command=(pnpm publish)
  if [ -n "$package_os" ] && [ -n "$package_cpu" ]; then
    publish_command=(pnpm "--config.os=${package_os}" "--config.cpu=${package_cpu}" publish)
  fi
  publish_args=(--access public --tag "$npm_tag" --no-git-checks)
  if [ -n "$DRY_RUN_FLAG" ]; then
    publish_args+=("$DRY_RUN_FLAG")
  fi

  if "${publish_command[@]}" "${publish_args[@]}"; then
    PUBLISHED_PACKAGES="${PUBLISHED_PACKAGES} @vertesia/${pkg_name}"
  else
    PUBLISH_FAILURES="${PUBLISH_FAILURES} @vertesia/${pkg_name}"
  fi

  cd "$(git rev-parse --show-toplevel)"
}

write_package_summary_rows() {
  local version="$1"
  local pkg_name package_name status pkg_url

  while IFS= read -r pkg_dir; do
    pkg_name=$(basename "$pkg_dir")
    package_name="@vertesia/${pkg_name}"
    if [[ " ${PUBLISH_FAILURES} " == *" ${package_name} "* ]]; then
      status="failed"
    elif [[ " ${PUBLISHED_PACKAGES} " == *" ${package_name} "* ]]; then
      [ "$DRY_RUN" = "true" ] && status="planned" || status="published"
    elif { [ "$pkg_name" = "create-plugin" ] || [ "$pkg_name" = "cli" ]; } && [ "$PUBLISH_STATUS" = "partial" ]; then
      status="withheld"
    else
      status="not attempted"
    fi
    if [ "$DRY_RUN" = "true" ]; then
      echo "| \`${package_name}\` | ${version} | ${status} |" >> "$GITHUB_STEP_SUMMARY"
    else
      pkg_url="https://www.npmjs.com/package/${package_name}?activeTab=versions"
      echo "| \`${package_name}\` | [${version}](${pkg_url}) | ${status} |" >> "$GITHUB_STEP_SUMMARY"
    fi
  done < <(workspace_package_dirs)
}

update_template_versions() {
  echo "=== Updating create-plugin templateVersions ==="

  # Get the llumiverse version from its root package.json
  llumiverse_version=$(node -e "console.log(JSON.parse(require('fs').readFileSync('llumiverse/package.json', 'utf8')).version)")

  echo "  @vertesia version: ${new_version}"
  echo "  @llumiverse version: ${llumiverse_version}"

  # Write both versions into create-plugin's package.json templateVersions field
  node -e "
    const fs = require('fs');
    const pkgPath = 'packages/create-plugin/package.json';
    const p = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    p.templateVersions = { '@vertesia': '${new_version}', '@llumiverse': '${llumiverse_version}' };
    fs.writeFileSync(pkgPath, JSON.stringify(p, null, 2) + '\n');
  "

  echo "  Updated packages/create-plugin/package.json templateVersions"

  # Update version in each template's package.json
  for tpl_dir in templates/*; do
    if [ -d "$tpl_dir" ] && [ -f "$tpl_dir/package.json" ]; then
      cd "$tpl_dir"
      npm version "${new_version}" --no-git-tag-version --allow-same-version
      echo "  Updated ${tpl_dir}/package.json version to ${new_version}"
      cd ../..
    fi
  done
}

write_github_summary() {
  # Skip if not running in GitHub Actions
  if [ -z "$GITHUB_STEP_SUMMARY" ]; then
    echo "Skipping GitHub summary (not running in GitHub Actions)"
    return
  fi

  echo "=== Writing GitHub Summary ==="

  # Get the version from root package.json
  version=$(npm pkg get version | tr -d '"')

  # Determine title based on dry run mode
  if [ "$PUBLISH_STATUS" = "partial" ]; then
    title="## Partial Package Publish"
  elif [ "$DRY_RUN" = "true" ]; then
    title="## Dry Run Summary"
  else
    title="## Published Packages"
  fi

  # Write summary table
  cat >> "$GITHUB_STEP_SUMMARY" << EOF
${title}

| Package | Version | Status |
| ------- | ------- | ------ |
EOF

  write_package_summary_rows "$version"

  # Add metadata
  cat >> "$GITHUB_STEP_SUMMARY" << EOF

**NPM Tag:** \`${npm_tag}\`
**Branch:** \`${REF}\`
**Dry Run:** \`${DRY_RUN}\`
**Status:** \`${PUBLISH_STATUS}\`
**Published/planned:** \`${PUBLISHED_PACKAGES# }\`
**Failed:** \`${PUBLISH_FAILURES# }\`
EOF

  if [ "$PUBLISH_STATUS" = "partial" ]; then
    if [ "$DRY_RUN" = "true" ]; then
      partial_effect="The dry run failed before a complete cohort could be validated. No npm tag was changed."
    else
      if create_plugin_published; then
        partial_effect="Successfully published packages, \`@vertesia/create-plugin\` included, already moved on \`${npm_tag}\`, but \`@vertesia/cli\` failed."
      else
        partial_effect="Successfully published packages already moved on \`${npm_tag}\`, but \`@vertesia/create-plugin\` was withheld."
      fi
      if [ "$RELEASE_TYPE" = "snapshot" ]; then
        partial_effect="${partial_effect} The snapshot version bump was not pushed."
      else
        partial_effect="${partial_effect} The immutable source tag was pushed before publishing began; branch propagation waits for a complete cohort."
      fi
    fi
    cat >> "$GITHUB_STEP_SUMMARY" << EOF

> Partial publish: ${partial_effect}
EOF
  fi
}

write_github_outputs() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "version=${new_version}" >> "$GITHUB_OUTPUT"
    echo "npm_tag=${npm_tag}" >> "$GITHUB_OUTPUT"
    echo "publish_status=${PUBLISH_STATUS}" >> "$GITHUB_OUTPUT"
    echo "published_packages=${PUBLISHED_PACKAGES# }" >> "$GITHUB_OUTPUT"
  fi
}

# =============================================================================
# Argument parsing and validation
# =============================================================================

# Default values
REF=""
DRY_RUN=false
RELEASE_TYPE=""
BUMP_TYPE=""
# Space-separated list of packages whose publish failed (collected in publish_packages).
PUBLISH_FAILURES=""
PUBLISHED_PACKAGES=""
PUBLISH_STATUS="pending"

# Parse named arguments
while [[ $# -gt 0 ]]; do
  case $1 in
    --ref)
      REF="$2"
      shift 2
      ;;
    --dry-run)
      # Check if next argument is a value (true/false) or another flag/end of args
      if [[ -n "$2" && "$2" != --* ]]; then
        if [[ "$2" = "true" ]]; then
          DRY_RUN=true
        elif [[ "$2" = "false" ]]; then
          DRY_RUN=false
        else
          echo "Error: Invalid value for --dry-run '$2'. Must be 'true' or 'false'."
          exit 1
        fi
        shift 2
      else
        # No value provided, default to true
        DRY_RUN=true
        shift
      fi
      ;;
    --release-type)
      RELEASE_TYPE="$2"
      shift 2
      ;;
    --bump-type)
      BUMP_TYPE="$2"
      shift 2
      ;;
    *)
      echo "Error: Unknown argument '$1'"
      echo "Usage: $0 --ref <ref> --release-type <type> --bump-type <type> [--dry-run [true|false]]"
      exit 1
      ;;
  esac
done

# Validate required arguments
if [ -z "$REF" ]; then
  echo "Error: Missing required argument: --ref"
  echo "Usage: $0 --ref <ref> --release-type <type> --bump-type <type> [--dry-run [true|false]]"
  exit 1
fi

if [ -z "$RELEASE_TYPE" ]; then
  echo "Error: Missing required argument: --release-type"
  echo "Usage: $0 --ref <ref> --release-type <type> --bump-type <type> [--dry-run [true|false]]"
  exit 1
fi

if [ -z "$BUMP_TYPE" ]; then
  echo "Error: Missing required argument: --bump-type"
  echo "Usage: $0 --ref <ref> --release-type <type> --bump-type <type> [--dry-run [true|false]]"
  exit 1
fi

# Validate release type
if [[ ! "$RELEASE_TYPE" =~ ^(release|snapshot)$ ]]; then
  echo "Error: Invalid release type '$RELEASE_TYPE'. Must be 'release' or 'snapshot'."
  exit 1
fi

# Validate bump type
if [[ ! "$BUMP_TYPE" =~ ^(minor|patch|keep)$ ]]; then
  echo "Error: Invalid bump type '$BUMP_TYPE'. Must be 'minor', 'patch', or 'keep'."
  exit 1
fi

# Validate that releases can only be published from a release branch (release/X.Y, e.g. release/1.4)
# or a legacy bare-numeric maintenance branch (skip in dry-run)
if [ "$RELEASE_TYPE" = "release" ] && [ "$DRY_RUN" != "true" ] && [[ ! "$REF" =~ ^release/[0-9]+\.[0-9]+$ ]] && [[ ! "$REF" =~ ^[0-9]+\.[0-9]+$ ]]; then
  echo "Error: Release versions can only be published from a 'release/X.Y' branch (e.g. release/1.4) or a maintenance branch."
  echo "Current branch: $REF"
  exit 1
fi

# Set dry run flag
if [ "$DRY_RUN" = "true" ]; then
  echo "=== DRY RUN MODE ENABLED ==="
  DRY_RUN_FLAG="--dry-run"
else
  DRY_RUN_FLAG=""
fi

source_sha="${RELEASE_SOURCE_SHA:-$(git rev-parse HEAD)}"
LLUMIVERSE_SHA="${LLUMIVERSE_SHA:-$(git -C llumiverse rev-parse HEAD)}"
export LLUMIVERSE_SHA
validate_release_source "$REF" "$source_sha"
npm_tag=$(resolve_package_channel "$REF" "$RELEASE_TYPE" "$source_sha")

echo "=== Package channel ==="
echo "Source ref: ${REF}"
echo "Source SHA: ${source_sha}"
echo "Target tag: ${npm_tag}"

# =============================================================================
# Main flow
# =============================================================================

RELEASE_IDENTITY="$(release_identity "$source_sha" "${LLUMIVERSE_SHA:-}")"
export RELEASE_IDENTITY
resume_release=false
if [[ -n "${VERSION_OVERRIDE:-}" ]]; then
  resume_status=0
  resume_release_tag "$VERSION_OVERRIDE" "$source_sha" || resume_status=$?
  if [[ "$resume_status" -eq 0 ]]; then
    resume_release=true
    new_version="$VERSION_OVERRIDE"
  elif [[ "$resume_status" -ne 1 ]]; then
    exit "$resume_status"
  fi
fi
if [[ "$resume_release" == "false" ]]; then
  update_package_versions
  update_template_versions
fi

if [[ "$(git -C llumiverse rev-parse HEAD)" != "$LLUMIVERSE_SHA" ]]; then
  echo "Llumiverse working tree differs from the prepared release identity" >&2
  exit 1
fi

echo "=== Building all packages ==="
pnpm build

if [[ "$DRY_RUN" == "false" ]]; then
  while IFS= read -r pkg_dir; do
    package_name="$(node -p "require('$pkg_dir/package.json').name")"
    ownership=0
    check_npm_identity "$package_name" "$new_version" || ownership=$?
    [[ "$ownership" != "2" ]] || exit 1
  done < <(workspace_package_dirs)
  if [[ "$resume_release" == "false" ]]; then
    persist_release_commit "$new_version"
  fi
fi

publish_packages

if [ -n "${PUBLISH_FAILURES// /}" ]; then
  PUBLISH_STATUS="partial"
  echo "=== Packages that FAILED to publish:${PUBLISH_FAILURES} ==="
  if create_plugin_published; then
    echo "@vertesia/create-plugin was published, so AppGen advertises this cohort; @vertesia/cli was not."
  else
    echo "@vertesia/create-plugin was not published, so AppGen will not advertise this incomplete cohort."
  fi
  write_github_summary
  write_github_outputs
  exit 1
fi

if [[ "$DRY_RUN" == "false" ]]; then
  propagate_published_release "$REF" "$new_version"
fi

PUBLISH_STATUS="complete"
write_github_summary
write_github_outputs

echo "=== Done ==="
