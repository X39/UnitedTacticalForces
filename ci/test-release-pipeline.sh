#!/bin/sh
# Exercise orchestration with inert commands; no application build or network access.
set -eu
repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
# The runner deliberately mounts /tmp noexec; command doubles need executable scratch.
temporary=$(mktemp -d "${TMPDIR:-$repo_root}/utf-release-test.XXXXXX")
trap 'rm -rf "$temporary"' EXIT HUP INT TERM

for failure in none dotnet-release react-assets worker-test worker-evidence; do
    workspace=$temporary/$failure
    mkdir -p "$workspace/ci" "$workspace/bin" \
        "$workspace/sources/ReactApp" "$workspace/sources/HostingContracts" \
        "$workspace/sources/GameServerImplementations" "$workspace/sources/CloudWorker" \
        "$workspace/tests/CloudWorker.Tests"
    cp "$repo_root/global.json" "$workspace/global.json"
    sed "s|/workspace|$workspace|g" "$repo_root/ci/check-and-package-release.sh" \
        > "$workspace/release.sh"
    cat > "$workspace/ci/check-ordinary.sh" <<'CHECK'
set -eu
printf '%s\n' "$1" >> "$TRACE"
test "$FAILURE" != "$1"
CHECK
    cat > "$workspace/bin/python3" <<'PYTHON'
#!/bin/sh
set -eu
script=${1##*/}
shift
case "$script" in
    assemble.py)
        printf '%s\n' "$*" >> "$TRACE"
        if [ "$1" = assemble ]; then printf 'checked archive\n' > "$4"; fi
        ;;
    verify-test-results.py) test "$FAILURE" != worker-evidence ;;
    *) exit 2 ;;
esac
PYTHON
    cat > "$workspace/bin/dotnet" <<'DOTNET'
#!/bin/sh
set -eu
printf 'dotnet %s\n' "$*" >> "$TRACE"
if [ "$1" = --version ]; then
    grep -q '"version": "10.0.404"' global.json
    printf '10.0.404\n'
fi
if [ "$1" = test ]; then
    test "$TMPDIR" = /tmp && test "$TEMP" = /tmp && test "$TMP" = /tmp
    test "$FAILURE" != worker-test
fi
DOTNET
    cat > "$workspace/bin/npm" <<'NPM'
#!/bin/sh
set -eu
printf 'npm %s\n' "$*" >> "$TRACE"
if [ "$1" = run ]; then test "$FAILURE" != react-assets; fi
NPM
    chmod +x "$workspace/bin/"*
    for command in npm dotnet python3; do
        test "$(PATH="$workspace/bin:$PATH" command -v "$command")" = "$workspace/bin/$command"
    done
    export TRACE=$workspace/trace FAILURE=$failure MOZAIC_REVISION=0123456789abcdef0123456789abcdef01234567
    export UTF_PROOF_DIRECTORY=$workspace/proof UTF_CHECK_PUBLISH_DIRECTORY=$workspace/.publish
    if PATH="$workspace/bin:$PATH" sh "$workspace/release.sh"; then
        test "$failure" = none
        for component in api web worker; do test -s "$workspace/images/$component.tar"; done
        test ! -e "$workspace/images/aska.tar"
        grep -q '^dotnet publish .*--no-build --no-restore' "$TRACE"
        test "$(grep -c '^assemble ' "$TRACE")" = 3
        # The React suites are separate jobs that the release job needs; it only builds the two asset sets.
        test "$(grep -c '^npm run build:assets' "$TRACE")" = 2
        if grep -q '^react-tests$\|^react-browser$' "$TRACE"; then exit 1; fi
    else
        test "$failure" != none
        test ! -d "$workspace/images"
        if grep -q '^assemble ' "$TRACE"; then exit 1; fi
    fi
done
printf 'Release orchestration passed: three outputs; every required suite fails closed.\n'
