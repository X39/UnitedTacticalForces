#!/bin/sh
# Sent by the release job as an SSH command. Only application state remains on the host.
set -eu
umask 077
action=$1
state=$HOME/.local/share/utf-release
legacy=$HOME/.config/mozaic-deploy/targets/utf
pg_image=docker.io/library/postgres:18.6-bookworm@sha256:afc7e2d441324c0388fa80c3d24f733b4194a4eb7f47dd8ee2b08eb1a24a647c
label=de.unitedtacticalforces.release
die() { printf 'UTF: %s\n' "$1" >&2; exit 1; }

# Distinguish an absent resource (1) from a broken Podman store (125).
exists() {
    if podman "$1" exists "$2"; then return 0; else status=$?; fi
    [ "$status" = 1 ] || die "could not inspect $1 $2"
    return 1
}
layout() {
    podman info >/dev/null || die 'the SSH account cannot use Podman'
    if [ -e "$legacy" ]; then
        [ ! -e "$state" ] || die 'both legacy and managed configuration exist'
        for file in api.env database.service database.pgpass database-ca.crt; do
            [ -s "$legacy/$file" ] || die 'incomplete legacy configuration; refusing to initialize a replacement database'
        done
        printf 'legacy\n'
        return
    fi
    if [ -e "$state" ]; then
        [ -d "$state" ] && [ ! -L "$state" ] && [ "$(cat "$state/layout")" = 1 ] &&
            [ -s "$state/api.env" ] && [ -s "$state/database.env" ] &&
            [ -s "$state/init/10-role.sql" ] || die 'incomplete UTF state; restore the original settings'
        printf 'managed\n'
        return
    fi
    # Rootless storage is per account. A replacement login cannot inventory a
    # surviving original login's database bindings, containers or volumes.
    if [ "$(id -un)" != utf-deploy ] && id -u utf-deploy >/dev/null 2>&1; then
        die 'the original UTF deploy account exists; verify the original installation before changing login'
    fi
    for unit in utf-api.service utf-web.service mozaic-utf-ordinary.service; do
        if [ -e "$HOME/.config/systemd/user/$unit" ]; then die 'retained UTF units have no matching configuration'; fi
    done
    for name in utf-api utf-web utf-api-previous utf-web-previous utf-database mozaic-app-utf-api mozaic-app-utf-web; do
        if exists container "$name"; then die "retained container $name has no matching UTF configuration"; fi
    done
    for name in utf-postgres-data utf-postgres-socket mozaic-app-utf-data mozaic-app-utf-hosting mozaic-app-utf-keyring; do
        if exists volume "$name"; then die "retained volume $name has no matching UTF configuration"; fi
    done
    if exists network mozaic-app-utf; then die 'retained UTF network has no matching configuration'; fi
    printf 'empty\n'
}
if [ "$action" = inspect ]; then layout; exit; fi

# A named, attached container holds the lock until the runner closes SSH stdin.
# A lost SSH session closes stdin and Podman removes its lock container.
if [ "$action" = lock ]; then
    exec podman run --pull=missing --rm -i --name utf-pipeline-release-lock --network none \
        --read-only --cap-drop=ALL --security-opt=no-new-privileges --entrypoint /bin/sh "$pg_image" \
        -c 'printf "locked\n"; cat >/dev/null'
fi

initialize() {
    parent=$HOME/.local/share
    mkdir -p "$parent"
    pending=$(mktemp -d "$parent/.utf-release.XXXXXXXX")
    trap 'rm -rf "$pending"' EXIT
    mkdir -m 700 "$pending/init" "$pending/backups"
    admin_password=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    app_password=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    [ "${#admin_password}" = 64 ] && [ "${#app_password}" = 64 ] || die 'could not generate database credentials'
    printf 'POSTGRES_USER=utf_admin\nPOSTGRES_DB=utf\nPOSTGRES_PASSWORD=%s\nPOSTGRES_INITDB_ARGS=--auth-local=scram-sha-256\n' "$admin_password" > "$pending/database.env"
    printf "CREATE ROLE utf_application LOGIN PASSWORD '%s';\nALTER DATABASE utf OWNER TO utf_application;\n" "$app_password" > "$pending/init/10-role.sql"
    printf 'Discord__Enabled=false\nConnectionStrings__database=Host=/var/run/postgresql;Database=utf;Username=utf_application;Password=%s\n' "$app_password" > "$pending/api.env"
    printf '1\n' > "$pending/layout"
    mv "$pending" "$state"
    trap - EXIT
}
owned() {
    case "$1" in
      container) value=$(podman inspect --format '{{index .Config.Labels "de.unitedtacticalforces.release"}}' "$2");;
      *) value=$(podman "$1" inspect --format '{{index .Labels "de.unitedtacticalforces.release"}}' "$2");;
    esac
    [ "$value" = 1 ] || die "$1 $2 belongs to another installation"
}
ensure_volume() {
    if exists volume "$1"; then owned volume "$1"
    else
        [ ! -e "$state/initialized" ] || die "managed volume $1 is missing; restore it before deploying"
        podman volume create --label "$label=1" "$1" >/dev/null
    fi
}
ensure_database() {
    if exists network mozaic-app-utf; then owned network mozaic-app-utf
    else podman network create --label "$label=1" mozaic-app-utf >/dev/null; fi
    for volume in utf-postgres-data utf-postgres-socket mozaic-app-utf-data mozaic-app-utf-hosting mozaic-app-utf-keyring; do
        ensure_volume "$volume"
    done
    if exists container utf-database; then
        owned container utf-database
        [ "$(podman inspect -f '{{.State.Running}}' utf-database)" = true ] || podman start utf-database >/dev/null
    else
        # Both Podman and the official Debian PostgreSQL image map the deploy user's
        # private init files to postgres (999) inside this container.
        podman run -d --name utf-database --label "$label=1" --restart unless-stopped --network none \
            --userns keep-id:uid=999,gid=999 --user 999:999 --env-file "$state/database.env" \
            -v utf-postgres-data:/var/lib/postgresql:U -v utf-postgres-socket:/var/run/postgresql:U \
            -v "$state/init:/docker-entrypoint-initdb.d:ro,Z" "$pg_image" postgres -c "listen_addresses=" >/dev/null
    fi
    for tick in $(seq 1 90); do
        if podman exec utf-database sh -ec 'PGPASSWORD=$POSTGRES_PASSWORD psql -XAt -U utf_admin -d utf -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()"' 2>/dev/null | grep -qx utf_application; then return; fi
        sleep 1
    done
    die 'PostgreSQL did not finish initializing the UTF database'
}
stop_managed() {
    if exists container "$1"; then owned container "$1"; podman stop --time 30 "$1" >/dev/null; fi
}
if [ "$action" = prepare ]; then
    mode=$(layout)
    case "$mode" in empty) initialize;; managed) :;; *) die 'existing database uses the legacy activation path';; esac
    ensure_database
    touch "$state/initialized"
    exit
fi
[ "$(layout)" = managed ] || die 'missing release state'
case "$action" in
  configure)
    cat > "$state/integrations.delta"
    touch "$state/integrations.env"
    # Preserve previously supplied credentials when an optional binding is absent.
    awk -F= 'FILENAME == ARGV[1] {updated[$1]=1; next} !($1 in updated)' \
        "$state/integrations.delta" "$state/integrations.env" > "$state/integrations.env.part"
    cat "$state/integrations.delta" >> "$state/integrations.env.part"
    rm "$state/integrations.delta"
    if grep -q '^Hosting__Providers__Hetzner__Token=.' "$state/integrations.env.part" &&
       grep -q '^Hosting__WorkerProvisioning__RegistryUsername=.' "$state/integrations.env.part" &&
       grep -q '^Hosting__WorkerProvisioning__RegistryToken=.' "$state/integrations.env.part"; then
        paused=false
    else
        printf '%s\n' 'Cloud worker provisioning is paused pending Hetzner and worker registry credentials.'
        paused=true
    fi
    sed '/^Hosting__ControlPlane__Paused=/d' "$state/integrations.env.part" > "$state/integrations.complete"
    printf 'Hosting__ControlPlane__Paused=%s\n' "$paused" >> "$state/integrations.complete"
    mv "$state/integrations.complete" "$state/integrations.env"
    rm "$state/integrations.env.part"
    ;;
  switch)
    api=$2 web=$3 revision=$4 worker=$5 bind=$6
    podman image exists "$api" && podman image exists "$web" || die 'a checked image is missing'
    # Recoverable restart of the same accepted revision needs no second migration.
    for role in api web; do
        if exists container "utf-$role"; then owned container "utf-$role"; fi
    done
    stop_managed utf-api
    backup=$(mktemp -d "$state/backups/$revision.XXXXXXXX")
    if ! podman exec utf-database sh -ec 'PGPASSWORD=$POSTGRES_PASSWORD pg_dump -U utf_admin -d utf -Fc --no-owner' > "$backup/database.dump.part" ||
       ! podman exec -i utf-database pg_restore -l < "$backup/database.dump.part" >/dev/null; then
        if exists container utf-api; then podman start utf-api >/dev/null; fi
        die 'database backup failed before migration'
    fi
    mv "$backup/database.dump.part" "$backup/database.dump"
    # Preserve the data and key ring at the same quiescent boundary as the database.
    for volume in mozaic-app-utf-data mozaic-app-utf-hosting mozaic-app-utf-keyring; do
        if ! podman volume export "$volume" > "$backup/$volume.tar"; then
            if exists container utf-api; then podman start utf-api >/dev/null; fi
            die 'volume backup failed before migration'
        fi
    done
    if [ -f "$state/pending" ]; then resuming=true; else resuming=false; fi
    printf '%s\n' "$revision" > "$state/pending.part"
    mv "$state/pending.part" "$state/pending"
    stop_managed utf-web
    for role in api web; do
        if exists container "utf-$role"; then
            if exists container "utf-$role-previous"; then
                owned container "utf-$role-previous"
                if [ "$resuming" = true ]; then podman rm "utf-$role" >/dev/null; continue; fi
                podman rm "utf-$role-previous" >/dev/null
            fi
            podman rename "utf-$role" "utf-$role-previous"
        fi
    done
    subnet=$(podman network inspect --format '{{(index .Subnets 0).Subnet}}' mozaic-app-utf)
    podman run -d --pull=never --restart unless-stopped --name utf-api --label "$label=1" --network mozaic-app-utf --network-alias api \
        --cap-drop=ALL --security-opt=no-new-privileges --read-only --userns keep-id:uid=1654,gid=1654 --user 1654:1654 \
        --memory=2048m --memory-swap=2048m --cpus=2 --pids-limit=512 --tmpfs /tmp:rw,nosuid,nodev,size=256m \
        -p 127.0.0.1:18091:8080 --env-file "$state/api.env" --env-file "$state/integrations.env" \
        -e ASPNETCORE_ENVIRONMENT=Production -e ASPNETCORE_HTTP_PORTS=8080 -e General__BasePath=/api \
        -e General__ApiBaseUrl=https://unitedtacticalforces.de/api/ -e General__ClientBaseUrl=https://unitedtacticalforces.de/ \
        -e Hosting__PersistentStorage__BasePath=/var/lib/united-tactical-forces/hosting -e Hosting__Secrets__KeyRingPath=/home/app/.aspnet/DataProtection-Keys \
        -e Testing__AuthorizationBypass__Enabled=false -e "ReverseProxy__KnownNetworks__0=$subnet" \
        -e "Hosting__WorkerProvisioning__ContainerImage=x39.mozaic.space/applications/utf/cloud-worker@$worker" \
        -e Hosting__WorkerProvisioning__RegistryServer=x39.mozaic.space \
        -v utf-postgres-socket:/var/run/postgresql:ro \
        -v mozaic-app-utf-data:/app/App_Data:U -v mozaic-app-utf-hosting:/var/lib/united-tactical-forces/hosting:U \
        -v mozaic-app-utf-keyring:/home/app/.aspnet/DataProtection-Keys:U "$api" >/dev/null
    podman run -d --pull=never --restart unless-stopped --name utf-web --label "$label=1" --network mozaic-app-utf \
        --cap-drop=ALL --security-opt=no-new-privileges --read-only --userns keep-id:uid=101,gid=101 --user 101:101 \
        --memory=2048m --memory-swap=2048m --cpus=2 --pids-limit=512 -p "$bind:18081:8080" \
        --tmpfs /tmp:rw,nosuid,nodev,size=256m --tmpfs /var/cache/nginx:rw,nosuid,nodev,size=32m --tmpfs /var/run:rw,nosuid,nodev,size=4m "$web" >/dev/null
    ;;
  accepted)
    mv "$state/pending" "$state/accepted"
    # Every name under this private directory was generated by mktemp above.
    ls -1dt "$state"/backups/*/ | tail -n +11 | while IFS= read -r old; do rm -rf "$old"; done
    ;;
  *) die 'unknown deployment operation';;
esac
