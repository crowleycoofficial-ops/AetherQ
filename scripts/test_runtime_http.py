"""HTTP authorization integration test using isolated state and synthetic credentials."""
import base64, json, os, pathlib, secrets, socket, subprocess, tempfile, time
from urllib.request import Request, urlopen
from urllib.error import HTTPError

def run(token):
    with tempfile.TemporaryDirectory() as tmp:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        url=f"http://127.0.0.1:{port}"
        env={**os.environ,"NODE_ENV":"production","PORT":str(port),"APP_URL":url,"AETHERQ_ACCESS_TOKEN":token,"AETHERQ_LOCAL_DEV":"0","AETHERQ_RUNTIME_STORE":str(pathlib.Path(tmp)/"test.sqlite"),"GEMINI_API_KEY":""}
        proc=subprocess.Popen(["./node_modules/.bin/tsx","server.ts"],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            def call(path,method="GET",auth=False,origin=None,body=None):
                headers={}
                if auth:headers["Authorization"]="Basic "+base64.b64encode(("aetherq:"+token).encode()).decode()
                if origin:headers["Origin"]=origin
                if body is not None:headers["Content-Type"]="application/json"
                req=Request(url+path,method=method,headers=headers,data=None if body is None else json.dumps(body).encode())
                try:
                    with urlopen(req,timeout=3) as r:return r.status
                except HTTPError as e:return e.code
            for _ in range(80):
                if proc.poll() is not None:raise AssertionError("Server exited")
                try:code=call("/api/runtime/health");break
                except OSError:time.sleep(.15)
            else:raise AssertionError("Server startup timeout")
            assert code==(401 if token else 503),code
            if token:
                assert call("/api/runtime/health",auth=True)==200
                assert call("/api/runtime/reset","POST",body={})==401
                assert call("/api/runtime/reset","POST",auth=True,origin="https://invalid.example",body={})==403
                assert call("/api/runtime/reset","POST",auth=True)==415
                assert call("/api/runtime/experiment/a","POST",auth=True,origin=url,body={"series":[1,2]})==400
                assert call("/api/runtime/reset","POST",auth=True,origin=url,body={})==200
        finally:
            proc.terminate()
            try:proc.wait(timeout=5)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
run("")
run(secrets.token_hex(24))
print("HTTP_AUTH: 7 assertions PASS")
