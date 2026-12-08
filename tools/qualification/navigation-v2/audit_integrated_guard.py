"""Run Worker 7's unchanged 28 negative controls in a disposable integrated checkout."""
import ast
import json
import pathlib
import subprocess
import tempfile

root=pathlib.Path(__file__).resolve().parents[3]
guard="tools/integration/wave5_security_gate.py"
def run(*args,cwd=root):
    return subprocess.run(args,cwd=cwd,check=True,text=True,capture_output=True).stdout.strip()
assert run("git","hash-object",guard)=="963daa1f2fb1dd1ac51aed5660198e9ace89e95d", "Accepted guard changed"
tree=ast.parse((root/"tools/qualification/navigation-v2/audit_wave5_guard.py").read_text())
# The accepted mutation list references the two literal source-path aliases
# "hook" and "panel". Resolve only those constants; do not execute the audit
# module or relax its mutation set.
aliases={}
for node in tree.body:
    if isinstance(node,ast.Assign) and len(node.targets)==1 and isinstance(node.targets[0],ast.Name) and node.targets[0].id in {"hook","panel"}:
        aliases[node.targets[0].id]=ast.literal_eval(node.value)
assert aliases=={
    "hook":"src/convoy/fieldLocation/useOperationalFieldTracking.tsx",
    "panel":"src/convoy/fieldLocation/ConnectedChannelFieldLocation.tsx",
}
def mutation_rows(value):
    assert isinstance(value,ast.List)
    for row in value.elts:
        assert isinstance(row,ast.Tuple) and len(row.elts)==3
        path,before,after=row.elts
        name=aliases[path.id] if isinstance(path,ast.Name) else ast.literal_eval(path)
        yield (name,ast.literal_eval(before),ast.literal_eval(after))
mutations=[]
for node in tree.body:
    if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=="mutations" for t in node.targets):
        mutations.extend(mutation_rows(node.value))
    if isinstance(node,ast.AugAssign) and isinstance(node.target,ast.Name) and node.target.id=="mutations":
        mutations.extend(mutation_rows(node.value))
assert len(mutations)==28
with tempfile.TemporaryDirectory() as tmp:
    checkout=pathlib.Path(tmp)/"integrated"
    run("git","worktree","add","--detach",str(checkout),"HEAD")
    try:
        run("python3",guard,cwd=checkout)
        results=[]
        for name,before,after in mutations:
            p=checkout/name
            original=p.read_bytes()
            try:
                text=original.decode()
                assert before in text, name
                p.write_text(text.replace(before,after))
                result=subprocess.run(["python3",guard],cwd=checkout,capture_output=True,text=True)
                results.append({"file":name,"mutation":before,"rejected":result.returncode!=0})
            finally:
                p.write_bytes(original)
        run("python3",guard,cwd=checkout)
        print(json.dumps({"scope":"integrated static guard mutations","head":run("git","rev-parse","HEAD"),"results":results},indent=2))
        assert all(r["rejected"] for r in results)
    finally:
        run("git","worktree","remove","--force",str(checkout))
