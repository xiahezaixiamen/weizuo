"""Local-only web app and PostgreSQL backup endpoint."""
import json
import os
import secrets
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import threading
import memory
import workspace
import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
HOME = Path(os.getenv("WEIZUO_HOME", r"D:\PostgreSQL"))
HOST = "127.0.0.1"
PORT = int(os.getenv("WEIZUO_PORT", "18765"))
APP_PASSWORD = HOME / "weizuo-password.txt"


LOCAL = f"http://{HOST}:{PORT}"
CLIENTS = {LOCAL, "https://weizuo.example", "https://xiahezaixiamen.github.io"}
PAIR = HOME / "pairing-code.txt"


def connect(admin=False):
    password = HOME / "password.txt" if admin else APP_PASSWORD
    return psycopg.connect(host=os.getenv("WEIZUO_DB_HOST", HOST), dbname=os.getenv("WEIZUO_DB", "weizuo"), connect_timeout=4,
                           user="postgres" if admin else "weizuo_app",
                           password=password.read_text().strip())


def install():
    if not PAIR.exists():
        PAIR.write_text(secrets.token_urlsafe(24))
    if not APP_PASSWORD.exists():
        APP_PASSWORD.write_text(secrets.token_hex(32))
    with connect(True) as db:
        if not db.execute("SELECT 1 FROM pg_roles WHERE rolname='weizuo_app'").fetchone():
            db.execute(sql.SQL("CREATE ROLE weizuo_app LOGIN PASSWORD {}").format(
                sql.Literal(APP_PASSWORD.read_text().strip())))
        db.execute("""CREATE TABLE IF NOT EXISTS public.weizuo_backup (
            id int PRIMARY KEY CHECK (id=1), revision bigint NOT NULL,
            saved timestamptz NOT NULL DEFAULT now(), payload jsonb NOT NULL)""")
        db.execute("GRANT SELECT, INSERT, UPDATE ON public.weizuo_backup TO weizuo_app")
        db.execute((ROOT / "local/schema.sql").read_text())
    with connect() as db:
        db.execute("SELECT revision FROM public.weizuo_backup")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(ROOT / "web"))

    def log_message(self, *args):
        pass  # No request logs or console in pythonw.

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        origin = self.headers.get("Origin")
        if self.path.startswith("/store/") and origin in CLIENTS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Weizuo-Pair")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        super().end_headers()

    def do_OPTIONS(self):
        if (self.headers.get("Host") != f"{HOST}:{PORT}" or
                self.headers.get("Origin") not in CLIENTS or not self.path.startswith("/store/")):
            return self.send_error(403)
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.headers.get("Host") != f"{HOST}:{PORT}":
            return self.send_error(403)
        super().do_GET()

    def do_POST(self):
        store = self.path in memory.ROUTES or self.path in ("/store/status", "/store/read", "/store/write")
        origin = self.headers.get("Origin")
        if (self.headers.get("Host") != f"{HOST}:{PORT}" or
                origin not in CLIENTS or
                self.headers.get("Content-Type") != "application/json"):
            return self.send_error(403)
        if origin != LOCAL and (not store or not secrets.compare_digest(
                self.headers.get("X-Weizuo-Pair", "").encode(), PAIR.read_bytes().strip())):
            return self.send_error(403)
        if not store and self.path not in ("/db/status", "/db/save", "/db/load"):
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 32 * 1024 * 1024:
                return self.send_error(413)
            body = json.loads(self.rfile.read(size))
            with connect() as db:
                if self.path in memory.ROUTES:
                    result = memory.request(db, self.path, body)
                elif store:
                    result = workspace.request(db, self.path, body)
                    if result is None:
                        return self.send_error(409)
                elif self.path == "/db/save":
                    data = body["data"]
                    if (data.get("app"), data.get("kind"), data.get("version")) != ("weizuo", "all", 1) or not data.get("rooms") or not data.get("roles"):
                        return self.send_error(400)
                    payload = json.dumps(data, ensure_ascii=False, allow_nan=False)
                    if body["revision"] == 0:
                        row = db.execute("""INSERT INTO public.weizuo_backup VALUES (1,1,now(),%s::jsonb)
                            ON CONFLICT DO NOTHING RETURNING revision,saved""", (payload,)).fetchone()
                    else:
                        row = db.execute("""UPDATE public.weizuo_backup SET revision=revision+1,
                            saved=now(), payload=%s::jsonb WHERE id=1 AND revision=%s
                            RETURNING revision,saved""", (payload, body["revision"])).fetchone()
                    if not row:
                        return self.send_error(409)
                else:
                    fields = "revision,saved,payload" if self.path == "/db/load" else "revision,saved"
                    row = db.execute("SELECT " + fields + " FROM public.weizuo_backup WHERE id=1").fetchone()
            if self.path == "/store/memory/import":
                memory.wake.set()
            if not store:
                result = {"revision": row[0], "saved": row[1].isoformat()} if row else {"revision": 0}
                if row and len(row) == 3:
                    result["data"] = row[2]
            encoded = json.dumps(result, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
        except (ValueError, KeyError, TypeError, AttributeError):
            self.send_error(400)
        except (psycopg.Error, OSError):
            self.send_error(503)


if __name__ == "__main__":
    if "--install" in sys.argv:
        install()
    else:
        if memory.folder:
            threading.Thread(target=memory.worker,args=(connect,),daemon=True).start()
        ThreadingHTTPServer((os.getenv("WEIZUO_BIND", HOST), PORT), Handler).serve_forever()
