# Mozaic CI and production deployment

[The UTF pipeline](.mozaic/release.yml) defines pull-request checks and the trusted `master` release.
Both run the React checks. Set the pipeline variable `UTF_BROWSER_TESTS=1` to include the React Chromium
journeys. The .NET Release tests include the Blazor Chromium journeys on both paths. The trusted release
checks the target, tests the worker with its own SDK, assembles all three images and deploys the exact API
and web images over SSH. It then publishes `utf/api`, `utf/web` and `utf/cloud-worker` to the applications
registry. Game workers run on their own targets.

See the [production host guide](deploy/host/README.md) for SSH, ingress, data, backups and provider settings,
and the [OCI assembly guide](ci/oci-assembly.md) for build inputs and digest verification.

# Container deployment

For a Docker or Podman deployment with a configurable public port and persistent PostgreSQL/application data, see [docs/container-deployment.md](docs/container-deployment.md).

# How to develop?

For development, use the IDE that matches your taste (personally, i highly
enjoy [Rider](https://www.jetbrains.com/rider/) but you may
use [Visual Studio Community](https://visualstudio.microsoft.com/de/) too).
In there, you just have to open the `.sln` file. Ensure that you have
the [development version of dotnet installed](https://dotnet.microsoft.com/en-us/download).
After opening the `.sln` file, you will be greeted with a project that contains numerous folders.
The backend is located in `source\X39.UnitedTacticalForces.Api` while the frontend is located
in `source\X39.UnitedTacticalForces.WebApp`.

# How to Install?

The installation for this is a two part system,
one is the static SPA front-end (the actual website),
the other one a dynamic back-end (the api the website communicates with).
Hence, follow both steps carefully:

## Back-End

### Linux-SystemD

1. Install postgresql on your machine
2. Log into your admin user using eg. `sudo -u postgres psql` (`\q` will exit the REPL terminal) and create a new user and database on it using the
   following SQL:
   ```postgresql
   CREATE USER username WITH PASSWORD 'password';
   CREATE DATABASE dbname;
   GRANT ALL PRIVILEGES ON DATABASE dbname TO username;
   ```
3. [Install dotnet on your machine](https://learn.microsoft.com/en-us/dotnet/core/install/linux)
4. Create a new folder at `/var/aspnetcore/utf-api`
5. Paste the [latest backend artifacts](https://github.com/X39/UnitedTacticalForces/actions) flat in here
6. Create a new file at `/etc/systemd/system/utf-api.service` with the following contents:
   ```
   [Unit]
   Description=UTF Web API
   
   [Service]
   WorkingDirectory=/var/aspnetcore/utf-api
   ExecStart=/usr/bin/dotnet /var/aspnetcore/utf-api/X39.UnitedTacticalForces.Api.dll
   Restart=always
   # Restart service after 10 seconds if dotnet service crashes:
   RestartSec=10
   KillSignal=SIGINT
   SyslogIdentifier=utf-api
   User=www-data
   Environment=ASPNETCORE_ENVIRONMENT=Production
   Environment=DOTNET_PRINT_TELEMETRY_MESSAGE=false
   
   [Install]
   WantedBy=multi-user.target
   ```
7. Create a new file at `var/aspnetcore/utf-api/appsettings.secret.json` with the following content:
   ```json
   {
     "ConnectionStrings": {
       "database": "YOUR_POSTGRES_CONNECTION_STRING"
     },
     "Steam": {
       // https://steamcommunity.com/dev/apikey
       "ApiKey": "YOUR_SECRET",
       "Username": "STEAM_USERNAME_ONLY_NEEDED_IF_ANONYMOUS_ONLY_FALSE",
       "Password": "STEAM_PASSWORD_ONLY_NEEDED_IF_ANONYMOUS_ONLY_FALSE"
     },
     "Jwt": {
       "SecretKey": "YOUR_SECRET_KEY"
     }
   }
   ```
8. Check the other `appsettings.json` files present if they match your liking.
   *It is recommended to write changes to the default values into a `appsettings.User.json` file instead of modifying
   the files directly.*
9. Start the API using `systemctl start utf-api`
10. Continue with the front-end installation, then come back here
11. Login to frontend
12. Use `sudo -u postgres psql` again to connect to postgres.
13. Enter `\connect dbname` to connect to the database created earlier
14. Use `INSERT INTO "RoleUser" ("RolesPrimaryKey", "UsersPrimaryKey") VALUES ((SELECT "PrimaryKey" FROM "Roles" WHERE "Identifier" = 'admin'), (SELECT "PrimaryKey" FROM "Users"));`
    to give yourself administrative rights.
    *Note that if more then a single user logged in, the value must be entered manually with the query above. Further users
    can be administrated from the web app*
15. You are done!

## Front-End

### Linux-NGINX with SSL

1. Create a new folder at `/var/www/utf-frontend`
2. Download the latest `Frontend` and `Frontend-React` artifacts from
   [GitHub Actions](https://github.com/X39/UnitedTacticalForces/actions). Extract `Frontend` into this directory, then
   extract the contents of `Frontend-React` into `wwwroot/next/` so both interfaces are served side by side.
3. Setup SSL certificate for your domain (in this case: `subdomain.yourdomain.xx`)
4. Add a file with the following contents to `/etc/nginx/sites-available/utf.webapp`:
   ```
   # HTTP server configuration
   server {
   listen      80;
   listen [::]:80;
   server_name subdomain.yourdomain.xx;
   
       # Redirect all HTTP traffic to HTTPS
       return 301 https://$host$request_uri;
   }
   
   # HTTPS server configuration
   server {
    listen      443 ssl http2;
    listen [::]:443 ssl http2;
    server_name subdomain.yourdomain.xx;
    root /var/www/utf-frontend/wwwroot;
   
       # SSL settings
       ssl_certificate /path/to/certificate.cer;
       ssl_certificate_key /path/to/certificate-key.key;
       ssl_session_timeout 5m;
       ssl_dhparam /path/to/diffie-hellman-parameter.pem;
       ssl_stapling on;
       ssl_stapling_verify on;
   
       # ASP.NET Core API location
       location /api {
           proxy_pass         http://localhost:5000; # Port where your API is running
           proxy_http_version 1.1;
           proxy_set_header   Upgrade $http_upgrade;
           proxy_set_header   Connection keep-alive;
           proxy_set_header   Host $host;
           proxy_cache_bypass $http_upgrade;
           proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header   X-Forwarded-Proto $scheme;
   
           # Blazor Server settings (if needed)
           proxy_buffering           off;
           proxy_buffer_size         16k;
           proxy_buffers             4 16k;
           proxy_busy_buffers_size   24k;
           proxy_max_temp_file_size 0;
        }

       # React beta assets and SPA deep-link fallback
       location = /next {
           return 301 /next/$is_args$args;
       }

       location ^~ /next/assets/ {
           try_files $uri =404;
           expires 1y;
           add_header Cache-Control "public, max-age=31536000, immutable" always;
       }

       location /next/ {
           try_files $uri $uri/ /next/index.html;
           add_header Cache-Control "no-cache" always;
       }
   
         # Blazor WebAssembly app location
         location / {
             try_files $uri $uri/ /index.html =404;
   
            # WebSockets settings (if needed)
            include /etc/nginx/mime.types;
            add_header Cache-Control no-cache always;
        }
   }
   ```
5. Create a link using `ln /etc/nginx/sites-enabled/utf-webapp /etc/nginx/sites-available/utf.webapp`
6. Reload your nginx server by using `service nginx reload`
## Provisioning observability

Cloud provisioning failures are persisted with lifecycle job status, stage, failure code, sanitized failure message,
timestamps, and attempts. Authorized server viewers can copy the lifecycle job identifier and failure code from the
server details page after an API restart. Hetzner failures retain the HTTP status plus the provider's allow-listed
`error.code`, `error.message`, and request identifier when supplied. Provider tokens, authorization headers, request
bodies, cloud-init, bootstrap credentials, and arbitrary response fields are excluded or redacted.

Remote logs correlate `LifecycleJobId`, `ServerId`, `DeploymentId`, `WorkerId`, and provisioning `IntentId`, together
with outcome, stage, sanitized failure, exception type, and stack trace. A non-local deployment must retain API
stdout/stderr through systemd, Docker, or another host collector. Centralized OpenTelemetry export is enabled when
`OTEL_EXPORTER_OTLP_ENDPOINT` is configured. Remote observability is operational only when either host console logs
are retained or an OTLP endpoint is configured; the bounded durable database/UI record does not replace stack traces
and centralized retention.

Optional emergency SSH access is configured under `Hosting:WorkerProvisioning`. Set
`AdministrativeSshEnabled`, install one or more `AdministrativeSshAuthorizedKeys`, and restrict
`AdministrativeSshSourceCidrs` to the operator networks that may reach TCP/22. New deployment hosts then receive a
key-only `utf-admin` account; password login and root login remain disabled. The server detail page returns the SSH
command and bootstrap/worker diagnostic commands only to users carrying the global `adm` claim. Existing deployment
hosts are not modified retroactively.

## ASKA dedicated servers

ASKA deployments use the provider-neutral cloud lifecycle and the official Windows dedicated server under Wine
and Xvfb. The standard worker includes this runtime support alongside Arma 3 and Counter-Strike 2 support.
Configure its single immutable reference at `Hosting:WorkerProvisioning:ContainerImage`; build it with
`docker build -f sources/CloudWorker/Dockerfile -t utf-cloud-worker .`. The bootstrap's game identifier selects
the executor. Aspire development workers use this same Dockerfile with the selected game's bootstrap file.
Game binaries are installed later on the dedicated deployment worker, never while building the image.

The server exposes UDP `27015` for gameplay and UDP `27016` for queries. Enter the required Steam authentication
token through the game-server secret workflow; never put it in AppHost configuration or a bootstrap file. The
worker generates the token-bearing properties file outside the file/preservation capabilities, then preserves only
the validated save identifier and ASKA world directory. Configuration profiles cover names, seed, region,
keep-world-alive, autosave, and game mode; the optional join password remains revealable through the authorized
secret workflow. Wine prefix initialization and startup readiness are bounded, and authentication failures are
reported without token content. ASKA initially shares the standard 7 GiB worker memory cap, so deployment profiles
must leave adequate operating headroom. Custom game preset upload is not supported in this version.
