import json
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')

home = Path(r"D:\PostgreSQL")
url = "http://127.0.0.1:18765/"
if subprocess.run(["docker","info"],capture_output=True).returncode:
    subprocess.run(["docker","desktop","start"],check=True)
subprocess.run(["docker","compose","up","-d","--wait"],cwd=home,check=True)
with urllib.request.urlopen(url, timeout=5) as response:
    if '围坐' not in response.read().decode():
        raise RuntimeError("Unexpected local web service")

print("[正常] 围坐本机服务", url, flush=True)
check = urllib.request.Request(url + "store/status", data=b"{}", headers={
    "Origin": url.rstrip("/"), "Content-Type": "application/json"
})
try:
    with urllib.request.urlopen(check, timeout=8) as response:
        revision = json.load(response)["revision"]
except (OSError, ValueError, KeyError) as exc:
    print("[失败] 本机页面已启动，但未能读取数据库状态。请检查数据库容器和本机服务版本。", flush=True)
    raise SystemExit(1) from exc
print("[正常] PostgreSQL 已连接", "· 尚未迁移数据" if not revision else f"· 数据版本 {revision}", flush=True)
if "--no-browser" not in sys.argv:
    print("正在打开本机版。原来的网页版记录请从原网页迁移。", flush=True)
    webbrowser.open(url)
    time.sleep(4)
