#!/usr/bin/env bash
set -euo pipefail

# The registry may still serve pre-publish metadata for a newly stamped dependency.
# Revalidate npm's cache on each attempt and cap total backoff at five minutes.
for delay in 10 20 30 60 60 60 60 0; do
  if output=$(npm install --package-lock-only --ignore-scripts --prefer-online 2>&1); then
    printf '%s\n' "$output"
    exit 0
  else
    status=$?
  fi

  printf '%s\n' "$output" >&2
  if [[ $delay == 0 || $output != *"code ETARGET"* ||
        ! $output =~ "No matching version found for @taquito/"[a-z0-9-]+"@^$VERSION." ]]; then
    exit "$status"
  fi

  echo "Waiting ${delay}s for Taquito $VERSION to appear on npm." >&2
  sleep "$delay"
done
