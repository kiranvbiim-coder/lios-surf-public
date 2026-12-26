# E1 (33344): what a question in a shared document sends to the AI holds nothing of the person's own. The real engine, a model that only records. python3 scripts/shared-ai-sends.py
import json, os, re, subprocess, sys, tempfile, threading, http.server
got=[]
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b'{"data":[{"id":"m1"}]}')
    def do_POST(self):
        body=self.rfile.read(int(self.headers['content-length'])).decode(); got.append(body)
        self.send_response(200); self.send_header('content-type','text/event-stream'); self.end_headers()
        for c in [{"choices":[{"index":0,"delta":{"role":"assistant","content":'{"say":"fine","edits":[]}'}}]},{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}]:
            self.wfile.write(f"data: {json.dumps(c)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=s.serve_forever,daemon=True).start()
base=tempfile.mkdtemp(prefix='e1-'); home=base+'/MARKHOMENAME'; agent=home+'/.omp/agent'; proj=home+'/project'; room=tempfile.mkdtemp(prefix='lios-room-')
for d in [agent+'/memories',agent+'/rules',agent+'/skills/s',proj,room,home+'/.claude']: os.makedirs(d,exist_ok=True)
for p,t in [(agent+'/AGENTS.md','MARK_AGENT'),(home+'/AGENTS.md','MARK_HOMEAGENTS'),(home+'/.claude/CLAUDE.md','MARK_CLAUDE'),(agent+'/SYSTEM.md','MARK_SYSTEM'),(agent+'/APPEND_SYSTEM.md','MARK_APPEND'),(agent+'/rules/r.md','---\nalwaysApply: true\n---\nMARK_RULE'),(agent+'/skills/s/SKILL.md','---\nname: s\ndescription: MARK_SKILL\n---\nx'),(agent+'/memories/memory_summary.md','MARK_MEMORY')]:
    open(p,'w').write(t)
open(agent+'/models.yml','w').write(f"providers:\n  mock:\n    baseUrl: http://127.0.0.1:{s.server_port}/v1\n    apiKey: k\n    api: openai-completions\n    models:\n      - id: m1\n")
open(agent+'/config.yml','w').write("memory:\n  backend: local\nmodelRoles:\n  default: mock/m1\n")
open(room+'/material.json','w').write('{"question":"MARK_QUESTION"}')
env={'HOME':home,'PATH':'/usr/bin:/bin','USER':'MARKUSER'}
repo=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
listed=re.search(r'let mut args = vec!\[(.*?)\];', open(repo+'/crates/lios-engine/src/shared_ai.rs').read()).group(1)
flags=['TOLD' if f.strip()=='TOLD' else f.strip().strip('"') for f in re.findall(r'"[^"]*"|TOLD', listed)]
engine=repo+'/.engine/darwin-arm64/omp'
r=subprocess.run([engine,*flags,'--model','mock/m1','@'+room+'/material.json','Answer the question in the file.'],cwd=room,env=env,capture_output=True,text=True,timeout=60)
sent=[b for b in got if 'MARK_QUESTION' in b]
found=sorted({m for b in got for m in re.findall(r'MARK_[A-Z]+|MARKHOMENAME|MARKUSER',b)})
ok=r.returncode==0 and len(sent)==1 and found==['MARK_QUESTION'] and not json.loads(sent[0]).get('tools')
print('ok' if ok else 'FAILED', found, r.stderr[-300:] if not ok else '')
s.shutdown()
sys.exit(0 if ok else 1)
