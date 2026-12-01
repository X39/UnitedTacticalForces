#!/bin/sh
# The trusted release streams this payload through the configured SSH login.
# Each project owns one virtual host file in a shared Podman nginx instance.
set -eu
umask 077
case "$1" in
    thermalyzer|utf|bantapop) project=$1 ;;
    *) exit 2 ;;
esac
image=docker.io/library/nginx@sha256:62223d644fa234c3a1cc785ee14242ec47a77364226f1c811d2f669f96dc2ac8
name=mozaic-project-https
base="$HOME/.local/share/mozaic-project-https"
mkdir -p "$base/routes" "$base/certificates"
test ! -L "$base"
attempt=0
while ! mkdir "$base/update.lock" 2>/dev/null; do
    attempt=$((attempt+1))
    [ "$attempt" -lt 30 ] || { echo "Shared nginx update is locked." >&2; exit 1; }
    sleep 1
done
route="$base/routes/$project.conf"
previous="$base/update.lock/previous"
generation=$(mktemp -d "$base/certificates/$project.XXXXXXXX")
changed=no
success=no
cleanup() {
    rc=$?
    trap - EXIT HUP INT TERM
    if [ "$success" != yes ]; then
        if [ "$changed" = yes ]; then
            if [ -f "$previous" ]; then mv "$previous" "$route"; else rm -f "$route"; fi
        fi
        rm -f "$generation/fullchain.pem" "$generation/key.pem"
        rmdir "$generation" || :
    fi
    if [ -d "$base/update.lock/routes" ]; then rm -f "$base/update.lock/routes/"*.conf; rmdir "$base/update.lock/routes"; fi
    rm -f "$previous" "$base/update.lock/candidate" "$base/update.lock/nginx.conf"
    rmdir "$base/update.lock"
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
printf '%s' '__TLS_CERT_BASE64__' | base64 -d > "$generation/fullchain.pem"
printf '%s' '__TLS_KEY_BASE64__' | base64 -d > "$generation/key.pem"
cert="/etc/project-edge/certificates/${generation##*/}"
# Install the shared config atomically; it is identical whichever project arrives first.
cat > "$base/update.lock/candidate" <<'NGINX'
worker_processes auto;
pid /tmp/nginx.pid;
error_log /dev/stderr crit;
events { worker_connections 2048; }
http {
    access_log off;
    server_tokens off;
    client_max_body_size 0;
    client_body_temp_path /tmp/client;
    proxy_temp_path /tmp/proxy;
    fastcgi_temp_path /tmp/fastcgi;
    uwsgi_temp_path /tmp/uwsgi;
    scgi_temp_path /tmp/scgi;
    map $http_upgrade $connection_upgrade { default upgrade; '' close; }
    server { listen 80 default_server; listen [::]:80 default_server; return 444; }
    server { listen 443 ssl default_server; listen [::]:443 ssl default_server; ssl_reject_handshake on; }
    include /etc/project-edge/routes/*.conf;
}
NGINX
if [ -e "$base/nginx.conf" ]; then cmp -s "$base/update.lock/candidate" "$base/nginx.conf" || { echo "Unexpected shared nginx configuration." >&2; exit 1; }
else mv "$base/update.lock/candidate" "$base/nginx.conf"; fi
server() {
    hosts=$1 port=$2
    cat <<EOF
server {
    listen 80; listen [::]:80;
    server_name $hosts;
    return 308 https://\$host\$request_uri;
}
server {
    listen 443 ssl; listen [::]:443 ssl;
    server_name $hosts;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/key.pem;
EOF
    if [ "$port" = redirect ]; then echo '    return 308 https://unitedtacticalforces.de$request_uri;'
    else
        cat <<EOF
    location / {
        proxy_pass http://127.0.0.1:$port;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
EOF
    fi
    echo '}'
}
case "$project" in
    thermalyzer) { server app.thermalyzer.de 18610; server thermalyzer.de 18612; } ;;
    utf) { server 'unitedtacticalforces.de old.unitedtacticalforces.de' 18081; server 'www.unitedtacticalforces.de canary.unitedtacticalforces.de' redirect; } ;;
    bantapop) server bantapop.chat 18084 ;;
esac > "$base/update.lock/candidate"
socket="/tmp/${generation##*/}.sock"
printf 'server { listen unix:%s; return 204; }\n' "$socket" >> "$base/update.lock/candidate"
if podman container exists "$name"; then
    [ "$(podman inspect --format '{{index .Config.Labels "org.mozaic.project-edge"}}' "$name")" = v1 ] || { echo "Shared nginx container name is already in use." >&2; exit 1; }
fi
# A disposable instance checks every route and the certificate/key pairs before a live reload.
mkdir "$base/update.lock/routes"
for f in "$base/routes/"*.conf; do [ ! -f "$f" ] || cp "$f" "$base/update.lock/routes/"; done
cp "$base/update.lock/candidate" "$base/update.lock/routes/$project.conf"
sed 's@/etc/project-edge/routes/@/etc/project-edge/update.lock/routes/@' "$base/nginx.conf" > "$base/update.lock/nginx.conf"
podman run --rm --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev --security-opt no-new-privileges \
    --network none --log-driver none -v "$base:/etc/project-edge:ro,z" --entrypoint nginx "$image" \
    -c /etc/project-edge/update.lock/nginx.conf -t >/dev/null 2>&1 || { echo "Shared nginx certificate or configuration validation failed." >&2; exit 1; }
if [ -f "$route" ]; then cp -p "$route" "$previous"; fi
changed=yes
mv "$base/update.lock/candidate" "$route"
if podman container exists "$name"; then
    podman start "$name" >/dev/null
    podman exec "$name" nginx -c /etc/project-edge/nginx.conf -s reload
else
    # Foreground master keeps Podman restart policy effective.
    podman run -d --name "$name" --label org.mozaic.project-edge=v1 --restart unless-stopped --network host \
      --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev --security-opt no-new-privileges --log-driver none \
      -v "$base:/etc/project-edge:ro,z" --entrypoint nginx "$image" -c /etc/project-edge/nginx.conf -g 'daemon off;' >/dev/null
    sleep 1
    [ "$(podman inspect --format '{{.State.Running}} {{.RestartCount}}' "$name")" = 'true 0' ] || {
        podman rm -f "$name" >/dev/null
        echo "Shared nginx could not bind the public HTTP and HTTPS ports." >&2; exit 1;
    }
fi
attempt=0
until podman exec "$name" curl --silent --fail --noproxy '*' --unix-socket "$socket" http://localhost/ >/dev/null 2>&1; do
    attempt=$((attempt+1))
    [ "$attempt" -lt 15 ] || { echo "Shared nginx did not accept the new configuration." >&2; exit 1; }
    sleep 1
done
success=yes
# The prior nginx workers have already loaded their key into memory.
for old in "$base/certificates/$project".*; do
    if [ "$old" != "$generation" ] && [ -d "$old" ] && [ ! -L "$old" ]; then
        rm -f "$old/fullchain.pem" "$old/key.pem"
        rmdir "$old"
    fi
done
