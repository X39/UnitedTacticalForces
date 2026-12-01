# Deploying UTF to a Podman host

The trusted Mozaic release connects to a Linux SSH account authorized for the organization CI public key.
The account needs a working Podman installation, a writable home and a POSIX shell. For rootless Podman this
includes its normal subordinate UID/GID mappings. The first release creates the application infrastructure
through that login. No UTF executable, unit file, PostgreSQL installation or bootstrap script needs to be installed.

The versioned endpoint and host key are in `deploy/production.json` and `deploy/known_hosts`. Keep the job's
`network.allow_connect` synchronized when changing the endpoint. Trusted pipeline settings can override the
SSH login with `DEPLOY_SSH_USER` and supply the replacement machine's verified ED25519 known-hosts line in
`DEPLOY_KNOWN_HOSTS`. `AMSEL_DEPLOY_SSH_KEY` is the client key matching `deploy/amsel-ci.pub`. The first
release step connects, checks Podman and identifies the state before running the production build. It discards the
preflight key file, then prepares it again after dependency scripts and compilation finish. SSH processes receive
only the executable search path and the authorized CONNECT proxy in their environment.

## New installations

The release creates a private application network, API data/hosting/key-ring volumes, PostgreSQL data and
socket volumes, and mode-0700 state under `~/.local/share/utf-release`. PostgreSQL 18 is pulled from Docker
Hub by its pinned digest. It listens only on a Unix socket. The API has its own generated database-owner
login with no cluster superuser privileges. Credentials and data persist across releases. App images come
directly from the checked Mozaic archives. The web image contains its nginx and public application configuration.

UTF serves HTTP on `127.0.0.1:18081` by default. For an external reverse proxy, set `UTF_WEB_BIND_ADDRESS`
to a reachable, firewalled host IP. If the pipeline owns HTTPS, supply a PEM certificate chain in `DEPLOY_TLS_CERTIFICATE` and its matching key in
`DEPLOY_TLS_PRIVATE_KEY` and use the loopback bind. The shared nginx edge uses the same SSH account and Podman
store as the other locally routed projects. Otherwise configure external HTTPS for `unitedtacticalforces.de` and
`old.unitedtacticalforces.de`, forwarding the original host and HTTPS scheme to that socket. Redirect the
`www` and `canary` aliases to the main host. The gateway forwards `/api/` internally. Direct API diagnostics
are available only on `127.0.0.1:18091`. The pipeline checks the public HTTPS revision and API response before
acceptance, so the public route must be available for that check. The site can start with an empty database.

Optional external service credentials are trusted pipeline variables. The release delivers their values over
SSH stdin. Omitting a previously supplied value retains the target's setting.

| Capability | Pipeline settings |
| --- | --- |
| Cloud worker provisioning | `HETZNER_TOKEN`, `UTF_WORKER_REGISTRY_USER`, `UTF_WORKER_REGISTRY_TOKEN`. Use a read-only Mozaic worker-image credential. Until all three exist the control plane stays paused. The API selects the immutable worker image packaged in the same release. |
| Steam Web API | `UTF_STEAM_API_KEY` |
| Discord | `UTF_DISCORD_CLIENT_ID`, `UTF_DISCORD_CLIENT_SECRET`, `UTF_DISCORD_BOT_TOKEN` |
| SMTP | `UTF_SMTP_HOST`, `UTF_SMTP_PORT`, `UTF_SMTP_USERNAME`, `UTF_SMTP_PASSWORD`, `UTF_SMTP_FROM_ADDRESS`, `UTF_SMTP_FROM_NAME`, `UTF_SMTP_SECURE_SOCKET` |

Before switching images the pipeline stops the writer, backs up PostgreSQL with the tools in the database
container, and exports the media, hosting and key-ring volumes at the same boundary. Keep an independent
off-host backup of the private state, database and volumes if a wiped server must recover existing records.
The last ten backup directories are kept after successful activation. After a migration or public verification
failure the prior containers and backups are retained. The next pipeline can fix forward. Restoring a prior
database is a separate recovery decision. Managed containers use the Podman `unless-stopped` restart policy.
Automatic recovery after a host reboot also depends on the distribution's Podman restart integration.

## Existing installations

A complete UTF target directory under `~/.config/mozaic-deploy/targets/utf` selects the established external
database and systemd deployment path. It keeps existing data ownership, credentials, mounts, ports and service
units. The release refreshes both application unit files itself. A different SSH login on a host that still has the original UTF account cannot claim an empty installation.
Partial state or retained UTF resources without
matching configuration stops deployment before initialization. Never discard such state to make a host appear
empty. Legacy hosts continue to supply their existing `HETZNER_TOKEN` binding to the release.

## Hosting and public verification

The API starts with the hosting control plane paused. `GET /api/hosting/control-plane` returns the effective
pause state without credentials. A paused API preserves queued work and rejects hosting mutations and worker
protocol calls with HTTP 503. Resume requires an explicit configuration change and an API restart. Review the
retained backlog and any existing game workers before enabling execution. The standard worker supports Arma 3,
ASKA and CS2 and uses separate persistent journal and runtime directories. Publishing the image does not start
a game worker.

The public root serves React and the old hostname serves Blazor. Both reach the same-origin `/api/` gateway.
The web container must preserve the incoming host. Verify the root and its assets, the deployed
`/_content/revision.json`, the anonymous database-backed `/api/events/upcoming` route and the old site's Blazor
boot resources. Enabled Steam and Discord integrations use host-specific `/api/signin-steam` and
`/api/signin-discord` callbacks and secure host-only sessions.
