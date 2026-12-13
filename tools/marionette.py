"""Minimal Marionette client for tools/preview-browser.sh.

Usage: marionette.py PORT STEP...   steps: jsf=FILE (chrome JS, prints its result), shot=PNG, sh=COMMAND, sleep=SECONDS
"""
import base64
import json
import socket
import subprocess
import sys
import time


class M:
    def __init__(self, port):
        for _ in range(100):
            try:
                self.s = socket.create_connection(("127.0.0.1", port)); break
            except OSError:
                time.sleep(0.2)
        self.id = 0
        self.read()
    def read(self):
        n = b""
        while not n.endswith(b":"):
            n += self.s.recv(1)
        n = int(n[:-1]); d = b""
        while len(d) < n:
            d += self.s.recv(n - len(d))
        return json.loads(d)
    def cmd(self, name, params=None):
        self.id += 1
        m = json.dumps([0, self.id, name, params or {}]).encode()
        self.s.sendall(str(len(m)).encode() + b":" + m)
        while True:
            r = self.read()
            if r[1] == self.id:
                if r[2]: raise RuntimeError(r[2])
                return r[3]

m = M(int(sys.argv[1]))
m.cmd("WebDriver:NewSession", {"capabilities": {}})
m.cmd("Marionette:SetContext", {"value": "chrome"})
for a in sys.argv[2:]:
    if a.startswith("shot="):
        png = m.cmd("WebDriver:TakeScreenshot", {"full": False})["value"]
        open(a[5:], "wb").write(base64.b64decode(png))
    elif a.startswith("sh="):
        subprocess.run(a[3:], shell=True)
    elif a.startswith("jsf="):
        value = m.cmd("WebDriver:ExecuteScript", {"script": open(a[4:]).read(), "args": []})["value"]
        if value not in (None, ""):
            print(value)
    elif a.startswith("sleep="):
        time.sleep(float(a[6:]))
