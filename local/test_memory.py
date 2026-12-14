"""Run with the local API venv. Uses a disposable DB and the Docker model image."""
import os
from pathlib import Path
import subprocess
import tempfile
import uuid
import shutil
import server
from psycopg import sql

name = "test_" + uuid.uuid4().hex
dbid = sql.Identifier(name)
admin = server.connect(True)
admin.autocommit = True
admin.execute(sql.SQL("CREATE DATABASE {}").format(dbid))
try:
    os.environ["WEIZUO_DB"] = name
    with server.connect(True) as db:
        db.execute("CREATE EXTENSION vector")
    server.install()
    with tempfile.TemporaryDirectory() as folder:
        web = Path(folder)/"web"
        shutil.copytree(server.ROOT/"web",web)
        for file in ["database.js","backups.js","index.html"]:
            p = web/file
            p.write_text(p.read_text(encoding="utf8").replace("18765","18767"),encoding="utf8")
        subprocess.run(["docker","run","--rm","-d","--name",name,"--network","weizuo-postgres_default",
            "-p","127.0.0.1:18767:18767","--read-only","-e","WEIZUO_DB="+name,"-e","WEIZUO_DB_HOST=db",
            "-e","WEIZUO_PORT=18767","-e","WEIZUO_BIND=0.0.0.0","-e","WEIZUO_MODEL=/m","-e","WEIZUO_HOME=/run/secrets",
            "-v",str(web)+":/app/web:ro","-v",str(server.HOME/"models/bge-zh")+":/m:ro",
            "-v",str(server.APP_PASSWORD)+":/run/secrets/weizuo-password.txt:ro","weizuo-local-api:2"],check=True)
        try:
            subprocess.run(["python","-X","utf8","tests/memory_ui.py"],check=True,env=dict(os.environ,WEIZUO_TEST_DB="disposable"))
        finally:
            subprocess.run(["docker","logs","--tail","12",name])
            subprocess.run(["docker","stop","-t","2",name],check=True)
finally:
    admin.execute(sql.SQL("DROP DATABASE {}").format(dbid))
    admin.close()
