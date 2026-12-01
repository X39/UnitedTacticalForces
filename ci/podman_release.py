"""Run a UTF release over ordinary SSH against an empty or pipeline-managed Podman host."""

from contextlib import contextmanager
import base64
import ipaddress
import os
import select
from pathlib import Path
import shlex
import subprocess
import sys
import time

SHELL = Path(__file__).with_name("podman-release.sh").read_text(encoding="utf-8")
SETTINGS = {
    "HETZNER_TOKEN": "Hosting__Providers__Hetzner__Token",
    "UTF_WORKER_REGISTRY_USER": "Hosting__WorkerProvisioning__RegistryUsername",
    "UTF_WORKER_REGISTRY_TOKEN": "Hosting__WorkerProvisioning__RegistryToken",
    "UTF_STEAM_API_KEY": "Steam__ApiKey",
    "UTF_DISCORD_CLIENT_ID": "Discord__OAuth__ClientId",
    "UTF_DISCORD_CLIENT_SECRET": "Discord__OAuth__ClientSecret",
    "UTF_DISCORD_BOT_TOKEN": "Discord__Bot__BotToken",
    **{f"UTF_SMTP_{var}": f"Email__Smtp__{field}" for var, field in (
        ("HOST", "Host"), ("PORT", "Port"), ("USERNAME", "Username"), ("PASSWORD", "Password"),
        ("FROM_ADDRESS", "FromAddress"), ("FROM_NAME", "FromName"), ("SECURE_SOCKET", "SecureSocket"))},
}


def command(action, *args):
    """Only public code and validated release identities are placed on the remote command line."""
    return shlex.join(("sh", "-c", SHELL, "utf-release", action, *args))


def bindings(env):
    lines = []
    for name, field in SETTINGS.items():
        value = env.get(name)
        if not value:
            continue
        if len(value) > 4096 or any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError(f"pipeline variable {name} is malformed")
        lines.append(f"{field}={value}\n")
    if env.get("UTF_DISCORD_BOT_TOKEN") or env.get("UTF_DISCORD_CLIENT_ID"):
        lines.append("Discord__Enabled=true\n")
    return "".join(lines)


def gateway_address(env):
    ip = ipaddress.ip_address(env.get("UTF_WEB_BIND_ADDRESS") or "127.0.0.1")
    if ip.is_multicast or ip.is_unspecified or getattr(ip, "scope_id", None):
        raise ValueError("invalid UTF_WEB_BIND_ADDRESS")
    return f"[{ip}]" if ip.version == 6 else str(ip)


def https_payload(env):
    cert = env.get("DEPLOY_TLS_CERTIFICATE")
    key = env.get("DEPLOY_TLS_PRIVATE_KEY")
    if not cert and not key:
        return None
    if not cert or not key or "-----BEGIN CERTIFICATE-----" not in cert or "PRIVATE KEY-----" not in key:
        raise ValueError("pipeline variables DEPLOY_TLS_CERTIFICATE and DEPLOY_TLS_PRIVATE_KEY must contain a PEM pair")
    if gateway_address(env) != "127.0.0.1":
        raise ValueError("pipeline variable UTF_WEB_BIND_ADDRESS must be 127.0.0.1 when using the local TLS edge")
    script = Path(__file__).with_name("serve-https.sh").read_text(encoding="utf-8")
    for marker, data in (("__TLS_CERT_BASE64__", cert), ("__TLS_KEY_BASE64__", key)):
        if marker not in script:
            raise ValueError("TLS edge script is missing a certificate binding")
        script = script.replace(marker, base64.b64encode(data.encode("ascii")).decode("ascii"))
    return script


@contextmanager
def lock(argv, environment, timeout=120):
    """Podman serializes releases even when different runner jobs share the target."""
    with subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=environment) as process:
        try:
            deadline = time.monotonic() + timeout
            ready = b""
            while len(ready) < len(b"locked\n"):
                readable, _, _ = select.select([process.stdout], [], [], max(0, deadline - time.monotonic()))
                if not readable:
                    process.kill()
                    raise ValueError("timed out obtaining the UTF deployment lock")
                chunk = os.read(process.stdout.fileno(), len(b"locked\n") - len(ready))
                ready += chunk
                if not chunk or not b"locked\n".startswith(ready):
                    raise ValueError("another UTF release holds the lock or the Podman lock could not start")
            yield
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def activate(run, api, web, worker, revision, site, wait, env, public_check):
    bind = gateway_address(env)
    configuration = bindings(env)
    for name, args, stdin in (
        ("prepare", (), None),
        ("configure", (), configuration),
        ("switch", (api, web, revision, worker, bind), None),
    ):
        code, output = run(command(name, *args), stdin)
        if code:
            print(f"UTF: {name} failed. Retained data and backups stay on the target.", file=sys.stderr)
            return 1
        if name == "configure" and "Cloud worker provisioning is paused" in output:
            print("UTF: cloud worker provisioning is paused pending external provider credentials.")
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline:
        status, output = run("podman inspect --format '{{.State.Running}} {{.Image}}' utf-api utf-web")
        if status == 0 and output.replace("sha256:", "").split() == ["true", api, "true", web]:
            if public_check(site, revision) is None:
                if run(command("accepted"))[0] == 0:
                    print(f"UTF: API and web running with verified images and public revision {revision}.")
                    return 0
                break
        time.sleep(5)
    print("UTF: release health verification failed. Prior containers and pre-migration backup retained.", file=sys.stderr)
    return 1
