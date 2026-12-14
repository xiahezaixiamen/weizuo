"""Probe the same read-only status request as the local UI."""
import json
from urllib.request import Request, urlopen

origin = "http://127.0.0.1:18765"
request = Request(origin + "/store/status", data=b"{}", headers={
    "Origin": origin, "Content-Type": "application/json"
})
with urlopen(request, timeout=5) as response:
    if not isinstance(json.load(response)["revision"], int):
        raise RuntimeError("Invalid status")
