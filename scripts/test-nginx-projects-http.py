#!/usr/bin/env python3
"""Exercise generated nginx locations against an isolated HTTP echo upstream."""

import http.client
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parent.parent
NGINX = os.environ.get("NGINX_TEST_BINARY") or shutil.which("nginx")
if not NGINX:
    print("  SKIP: N14 HTTP regression requires nginx or NGINX_TEST_BINARY")
    raise SystemExit(0)


def free_port():
    """Reserve an available unprivileged loopback port for the temporary server."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request(port, method, path, size=0):
    """Send directly without following redirects, preserving the request method."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        conn.request(method, path, b"x" * size, {"Content-Type": "application/json"})
        response = conn.getresponse()
        return response.status, dict(response.getheaders()), response.read()
    finally:
        conn.close()


with tempfile.TemporaryDirectory(prefix="takt-nginx-http-") as directory:
    work = Path(directory)
    for prefix, limit in [("/takt", "10m"), ("/alternate", "12m")]:
        rendered = subprocess.check_output(
            [str(ROOT / "scripts/setup-nginx-takt.sh"), "--print"],
            env={**os.environ, "PREFIX": prefix, "BODY_LIMIT": limit}, text=True,
        )
        sections = re.split(r"^### .+\n", rendered, flags=re.MULTILINE)
        proxy, fixed = sections[2], sections[3]
        # Removing only the exact collection route reconstructs the faulty prefix behavior.
        broken, count = re.subn(
            r"location = " + re.escape(prefix) + r"/api/projects \{[^}]+\}\n",
            "", fixed,
        )
        assert count == 1, "missing exact collection location"
        for variant, locations in [("broken", broken), ("fixed", fixed)]:
            port, upstream = free_port(), free_port()
            inside_port, inside_upstream = port, upstream
            inside_work = str(work)
            (work / "proxy.conf").write_text(proxy)
            locations = locations.replace("/etc/nginx/snippets/takt-proxy.conf", inside_work + "/proxy.conf")
            config = f'''daemon off;
master_process off;
pid {inside_work}/nginx.pid;
error_log stderr;
events {{ worker_connections 64; }}
http {{
    access_log off;
    client_body_temp_path {inside_work}/body;
    proxy_temp_path {inside_work}/proxy;
    upstream takt_backend {{ server 127.0.0.1:{inside_upstream}; }}
    upstream takt_hook {{ server 127.0.0.1:{inside_upstream}; }}
    server {{
        listen 127.0.0.1:{inside_upstream};
        client_max_body_size 0;
        location / {{
            default_type application/json;
            return 200 '{{"method":"$request_method","path":"$request_uri","prefix":"$http_x_forwarded_prefix","length":"$http_content_length"}}';
        }}
    }}
    server {{
        listen 127.0.0.1:{inside_port};
        server_name localhost;
        {locations}
    }}
}}
'''
            (work / "nginx.conf").write_text(config)
            command = [NGINX]
            with (work / "stderr.log").open("w+") as log:
                process = subprocess.Popen(command + ["-p", inside_work + "/", "-c", inside_work + "/nginx.conf"], stderr=log, stdout=log)
                try:
                    deadline = time.monotonic() + 20
                    while True:
                        try:
                            request(port, "GET", prefix + "/health")
                            break
                        except OSError:
                            if process.poll() is not None or time.monotonic() > deadline:
                                log.seek(0)
                                raise AssertionError(log.read())
                            time.sleep(0.1)
                    collection = prefix + "/api/projects"
                    for method in ["GET", "POST"]:
                        status, headers, body = request(port, method, collection, 3 if method == "POST" else 0)
                        if variant == "broken":
                            assert status == 301 and headers["Location"].endswith(collection + "/"), (status, headers)
                        else:
                            assert status == 200 and "Location" not in headers, (status, headers)
                            echo = json.loads(body)
                            assert echo == {"method": method, "path": collection, "prefix": prefix, "length": "3" if method == "POST" else "0"}, echo
                    if variant == "fixed":
                        for method, suffix, size in [
                            ("GET", "?page=2", 0),
                            ("GET", "/example", 0),
                            ("GET", "/example/media/image.gif", 0),
                            ("POST", "/example/media", 13 * 1024 * 1024),
                            ("POST", "/import", 46 * 1024 * 1024),
                        ]:
                            status, headers, body = request(port, method, collection + suffix, size)
                            assert status == 200 and "Location" not in headers, (suffix, status)
                            echo = json.loads(body)
                            assert echo["method"] == method and echo["path"] == collection + suffix and echo["prefix"] == prefix, echo
                            assert echo["length"] == str(size), echo
                        # Collection keeps the ordinary limit, unlike media and import.
                        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
                        try:
                            conn.putrequest("POST", collection)
                            conn.putheader("Content-Length", str(13 * 1024 * 1024))
                            conn.endheaders()
                            response = conn.getresponse()
                            assert response.status == 413, response.status
                            response.read()
                        finally:
                            conn.close()
                finally:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
            print(f"  OK: N14 {prefix} {variant}: GET/POST path, method and body limits")
