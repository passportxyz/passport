#!/usr/bin/env bash
# Runs passportxyz/core-infra's GCP workflows from this repository's release
# and waits for them, so a release reaches GCP as well as AWS.
#
#   core-infra.sh dispatch <workflow-file> [input=value ...]  prints the run id
#   core-infra.sh wait <run-id> [run-id ...]                  fails unless every run succeeded
#   core-infra.sh image <run-id>                              prints a gcp-build-image run's digest
#
# GH_TOKEN must be allowed Actions read and write on core-infra. The run id
# comes from the dispatch response; guessing it from the run list could pick
# up somebody else's run of the same workflow.
set -euo pipefail

repo=${CORE_INFRA_REPO:-passportxyz/core-infra}
ref=${CORE_INFRA_REF:-main}
poll_seconds=${CORE_INFRA_POLL_SECONDS:-20}
timeout_seconds=${CORE_INFRA_TIMEOUT_SECONDS:-5400}

if [ -z "${GH_TOKEN:-}" ]; then
  echo "::error::CORE_INFRA_DISPATCH_TOKEN is not set; GCP deploys need it (see .github/workflows/gcp_deploy_generic.yml)" >&2
  exit 1
fi

dispatch() {
  local workflow=$1
  shift
  local args=(-X POST "repos/$repo/actions/workflows/$workflow/dispatches" -f "ref=$ref" -F return_run_details=true)
  local pair
  for pair in "$@"; do
    args+=(-f "inputs[${pair%%=*}]=${pair#*=}")
  done
  local response id
  response=$(gh api "${args[@]}")
  id=$(jq -r '.workflow_run_id // empty' <<<"$response")
  if [ -z "$id" ]; then
    echo "::error::dispatching $workflow returned no run id: $response" >&2
    exit 1
  fi
  echo "$workflow $* -> $(jq -r '.html_url // .run_url // empty' <<<"$response")" >&2
  echo "$id"
}

# Waits for every run, even after one fails, so each failure is reported and
# no run is left going unobserved.
wait_for() {
  local pending=("$@") failed=() next=() waited=0
  local id out err status conclusion url
  err=$(mktemp)
  while :; do
    next=()
    for id in "${pending[@]}"; do
      if out=$(gh api "repos/$repo/actions/runs/$id" --jq '[.status, (.conclusion // "-"), .html_url] | @tsv' 2>"$err"); then
        IFS=$'\t' read -r status conclusion url <<<"$out"
      elif grep -qE '\(HTTP (401|403|404)\)' "$err" && ! grep -qi 'rate limit' "$err"; then
        # A bad token or a wrong run id will not fix itself.
        echo "::error::cannot read core-infra run $id: $(cat "$err")" >&2
        failed+=("$id")
        continue
      else
        # A rate limit or a server blip is retried until the timeout: one must not fail a release.
        echo "polling core-infra run $id failed, will retry: $(cat "$err")" >&2
        next+=("$id")
        continue
      fi
      if [ "$status" != completed ]; then
        next+=("$id")
      elif [ "$conclusion" = success ]; then
        echo "core-infra run $id succeeded: $url" >&2
      else
        # cancelled counts as failed: a newer run in the same concurrency group
        # replaced this one, so this release's change was not applied.
        echo "::error::core-infra run $id ended $conclusion: $url" >&2
        failed+=("$id")
      fi
    done
    [ "${#next[@]}" -eq 0 ] && break
    pending=("${next[@]}")
    if [ "$waited" -ge "$timeout_seconds" ]; then
      for id in "${pending[@]}"; do
        echo "::error::core-infra run $id not finished after ${timeout_seconds}s: https://github.com/$repo/actions/runs/$id" >&2
      done
      failed+=("${pending[@]}")
      break
    fi
    sleep "$poll_seconds"
    waited=$((waited + poll_seconds))
  done
  rm -f "$err"
  if [ "${#failed[@]}" -gt 0 ]; then
    echo "::error::${#failed[@]} of $# core-infra runs did not succeed: ${failed[*]}" >&2
    return 1
  fi
}

image() {
  local id=$1 dir digest
  dir=$(mktemp -d)
  gh run download "$id" --repo "$repo" --name gcp-image --dir "$dir" >&2
  digest=$(tr -d '[:space:]' <"$dir/image")
  rm -rf "$dir"
  if [[ "$digest" =~ ^[^@]+@sha256:[0-9a-f]{64}$ ]]; then
    echo "$digest"
  else
    echo "::error::run $id gave no image digest (got '$digest')" >&2
    exit 1
  fi
}

command=${1:-}
shift || true
if [ "$command" != dispatch ] && [ -z "${1:-}" ]; then
  echo "::error::$command needs a run id" >&2
  exit 2
fi
case "$command" in
  dispatch) dispatch "$@" ;;
  wait) wait_for "$@" ;;
  image) image "$@" ;;
  *)
    echo "usage: $0 dispatch|wait|image ..." >&2
    exit 2
    ;;
esac
