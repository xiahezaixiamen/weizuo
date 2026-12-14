import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

home = Path(r"D:\PostgreSQL")
url = "http://127.0.0.1:18765/"
if subprocess.run(["docker","info"],capture_output=True).returncode:
    subprocess.run(["docker","desktop","start"],check=True)
subprocess.run(["docker","compose","up","-d","--wait"],cwd=home,check=True)
for i in range(40):
    try:
        with urllib.request.urlopen(url,timeout=2) as response:
            if '围坐' not in response.read().decode():
                raise RuntimeError("Port 18765 is occupied")
        if "--no-browser" not in sys.argv:
            webbrowser.open(url)
        break
    except OSError:
        if not i:
            subprocess.Popen([str(Path(sys.executable).with_name("pythonw.exe")),
                              str(Path(__file__).with_name("server.py"))],
                             creationflags=subprocess.CREATE_NO_WINDOW)
        time.sleep(.4)
else:
    raise RuntimeError("Local server unavailable")
