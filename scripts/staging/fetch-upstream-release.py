"""Download one consistent public rolling release; never execute remote code."""
import csv
import hashlib
import json
import pathlib
import sys
import urllib.request

API = "https://api.github.com/repos/ehlersio/nhl-contracts/releases/tags/contracts"
HEADERS = {"Accept":"application/vnd.github+json","User-Agent":"CapLens-staging-CI"}
out = pathlib.Path(sys.argv[1])
out.mkdir(exist_ok=False)

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url,headers=HEADERS), timeout=120) as response:
        return response.read()

def release():
    return json.loads(get(API))

def index(data):
    return {a["name"]:a for a in data["assets"]}

before = release()
assets = index(before)
selected = {}
for name in ("contracts.json","contract_seasons.json","timestamp.json","sources.json"):
    actual = name if name in assets else ("sources.csv" if name=="sources.json" and "sources.csv" in assets else None)
    if actual is None:
        raise RuntimeError(f"Missing expected release asset: {name}; available: {sorted(assets)}")
    asset = assets[actual]
    link = asset["browser_download_url"]
    if not link.startswith("https://github.com/ehlersio/nhl-contracts/releases/download/contracts/"):
        raise RuntimeError("Unexpected upstream asset URL")
    raw = get(link)
    digest = hashlib.sha256(raw).hexdigest()
    if len(raw) != asset["size"]:
        raise RuntimeError(f"Asset size mismatch: {actual}")
    if asset.get("digest") and asset["digest"] != "sha256:"+digest:
        raise RuntimeError(f"Asset digest mismatch: {actual}")
    selected[name] = {"asset":actual,"id":asset["id"],"updated_at":asset["updated_at"],"sha256":digest,"size":len(raw)}
    if actual.endswith(".csv"):
        rows = list(csv.DictReader(raw.decode("utf-8-sig").splitlines()))
        (out/name).write_text(json.dumps(rows,ensure_ascii=False),encoding="utf-8")
        (out/actual).write_bytes(raw)
    else:
        json.loads(raw)
        (out/name).write_bytes(raw)
after = release()
current = index(after)
for v in selected.values():
    a = current.get(v["asset"])
    if not a or a["id"] != v["id"] or a["updated_at"] != v["updated_at"] or a["size"] != v["size"]:
        raise RuntimeError("Rolling release changed during download; rerun to get one consistent snapshot")
manifest = {"release_id":before["id"],"tag":before["tag_name"],"assets":selected}
(out/"download-manifest.json").write_text(json.dumps(manifest,indent=2),encoding="utf-8")
print(json.dumps(manifest,indent=2))
print("Upstream metadata:",(out/"timestamp.json").read_text(encoding="utf-8")[:4000])
