import os, sys, uuid, threading, subprocess
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1])
import server
import tempfile
from psycopg import sql
name="test_"+uuid.uuid4().hex
original=server.connect
with original(True) as admin:
    admin.autocommit=True
    ident=sql.Identifier(name)
    admin.execute(sql.SQL("CREATE DATABASE {}").format(ident))
    try:
        def test_connect(admin=False):
            return server.psycopg.connect(host=server.HOST,dbname=name,user="postgres" if admin else "weizuo_app",
                 password=((server.HOME/"password.txt") if admin else server.APP_PASSWORD).read_text().strip())
        tmp = tempfile.TemporaryDirectory()
        server.PAIR = Path(tmp.name) / 'pair.txt'
        server.PAIR.write_text('temporary-test-code')
        server.connect=test_connect
        with test_connect(True) as db:
            db.execute("CREATE EXTENSION IF NOT EXISTS vector")
        server.install()
        with server.ThreadingHTTPServer((server.HOST,server.PORT),server.Handler) as http:
            threading.Thread(target=http.serve_forever,daemon=True).start()
            subprocess.run(["python","-X","utf8","tests/postgres_ui.py"],check=True,env=dict(os.environ, WEIZUO_TEST_DB="disposable"))
            http.shutdown()
    finally:
        tmp.cleanup()
        admin.execute(sql.SQL("DROP DATABASE {}").format(ident))
