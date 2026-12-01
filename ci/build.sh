#!/bin/sh
# Check and package only inside an ordinary Mozaic worker job.
set -eu
# Build dependencies and test processes do not need deployment inputs.
unset AMSEL_DEPLOY_SSH_KEY DEPLOY_SSH_USER DEPLOY_KNOWN_HOSTS DEPLOY_TLS_CERTIFICATE DEPLOY_TLS_PRIVATE_KEY \
    HETZNER_TOKEN UTF_WORKER_REGISTRY_USER UTF_WORKER_REGISTRY_TOKEN UTF_STEAM_API_KEY \
    UTF_DISCORD_CLIENT_ID UTF_DISCORD_CLIENT_SECRET UTF_DISCORD_BOT_TOKEN UTF_SMTP_HOST UTF_SMTP_PORT \
    UTF_SMTP_USERNAME UTF_SMTP_PASSWORD UTF_SMTP_FROM_ADDRESS UTF_SMTP_FROM_NAME UTF_SMTP_SECURE_SOCKET
report_resources()
{
    # Best-effort observations from this necessary job, without changing its limits.
    for name in memory.peak memory.events pids.peak pids.events; do
        path=/sys/fs/cgroup/$name
        if [ -r "$path" ]; then
            printf '[utf] cgroup %s\n' "$name"
            head -c 512 "$path" || true
        fi
    done
}
trap 'status=$?; set +e; report_resources; exit "$status"' EXIT
cd /workspace
mode=${1:?A CI check name is required}
shift
if [ "$mode" = react-browser-optional ]; then
    # Optional, off by default: the React browser journeys (every Playwright viewport project) pushed the release
    # past the runner's 60 minute job limit. Set the pipeline variable UTF_BROWSER_TESTS=1 to run them; they then
    # gate the release.
    if [ "${UTF_BROWSER_TESTS:-0}" != 1 ]; then
        printf 'React browser journeys skipped (set UTF_BROWSER_TESTS=1 to run them)\n'
        exit 0
    fi
    mode=react-browser
fi
case "$mode" in
    react-tests|react-browser|dotnet-release|release) ;;
    *) printf 'Unsupported ordinary job: %s\n' "$mode" >&2; exit 2 ;;
esac
export HOME=/workspace/.home
# Browser profiles and compiler scratch must fit the bounded disk workspace, not the small /tmp mount.
export TMPDIR=/workspace/.mozaic-work/tmp
export TEMP="$TMPDIR" TMP="$TMPDIR"
export npm_config_cache=/workspace/.npm-cache NUGET_PACKAGES=/workspace/.nuget/packages
export DOTNET_CLI_HOME=/workspace/.dotnet-home DOTNET_PROCESSOR_COUNT=1
export UTF_PROOF_DIRECTORY=/workspace/test-results
export UTF_CHECK_PUBLISH_DIRECTORY=/workspace/.publish
mkdir -p "$HOME" "$UTF_PROOF_DIRECTORY" "$UTF_CHECK_PUBLISH_DIRECTORY" "$TMPDIR"
chmod 700 "$TMPDIR"
python3 ci/assemble.py stage-node /workspace/.node
export PATH="/workspace/.node/bin:$PATH"
case "$mode" in
    dotnet-release|release)
        python3 ci/assemble.py stage-dotnet /workspace/.dotnet 201
        export DOTNET_ROOT=/workspace/.dotnet PATH="/workspace/.dotnet:$PATH"
        ;;
esac
case "$mode" in
    release)
        sh ci/test-release-pipeline.sh
        python3 -B -m unittest discover -s ci -p 'test_*.py'
        sh ci/check-and-package-release.sh
        ;;
    react-tests|dotnet-release|react-browser)
        sh ci/check-ordinary.sh "$mode" "$@"
        ;;
esac
