import sys
import os
import json
import urllib.request
import urllib.error

sys.stdout.reconfigure(errors='replace')

# 尝试从环境变量和 .env 文件加载 GITHUB_TOKEN
GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN", "")
if not GITHUB_TOKEN:
    env_path = os.path.join(os.path.dirname(__file__), "..", ".env")
    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line.startswith("GITHUB_TOKEN="):
                    val = line.split("=", 1)[1].strip().strip('"').strip("'")
                    if val:
                        GITHUB_TOKEN = val
                    break
    except FileNotFoundError:
        pass

REPOS = [
    "perkfly/ex-skill",
    "CopilotKit/open-multi-agent-canvas",
    "langchain-ai/agent-chat-ui",
    "obot-platform/obot",
    "OpenLoaf/OpenLoaf",
]

def fetch_repo(owner, name):
    url = f"https://api.github.com/repos/{owner}/{name}"
    headers = {"User-Agent": "python-script", "Accept": "application/vnd.github+json"}
    if GITHUB_TOKEN:
        headers["Authorization"] = f"Bearer {GITHUB_TOKEN}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        msg = f"HTTP {e.code}"
        try:
            body = json.loads(e.read().decode("utf-8"))
            msg += f" — {body.get('message', '')}"
        except Exception:
            pass
        return {"error": msg, "full_name": f"{owner}/{name}"}
    except Exception as e:
        return {"error": str(e), "full_name": f"{owner}/{name}"}

for full_name in REPOS:
    owner, name = full_name.split("/")
    print(f"=" * 80)
    print(f"  {full_name}")
    print(f"=" * 80)

    data = fetch_repo(owner, name)

    if "error" in data:
        print(f"  Error: {data['error']}")
        print()
        continue

    print(f"  Name:        {data.get('name', 'N/A')}")
    print(f"  Full Name:   {data.get('full_name', 'N/A')}")
    print(f"  Description: {data.get('description') or '(none)'}")
    print(f"  Homepage:    {data.get('homepage') or '(none)'}")
    print(f"  Language:    {data.get('language') or '(none)'}")
    print(f"  Stars:       {data.get('stargazers_count', 0)}")
    print(f"  Forks:       {data.get('forks_count', 0)}")
    print(f"  Open Issues: {data.get('open_issues_count', 0)}")
    print(f"  Watchers:    {data.get('watchers_count', 0)}")
    print(f"  Default Br:  {data.get('default_branch', 'N/A')}")
    print(f"  Archived:    {data.get('archived', False)}")
    print(f"  Private:     {data.get('private', False)}")
    print(f"  Created:     {data.get('created_at', 'N/A')}")
    print(f"  Updated:     {data.get('updated_at', 'N/A')}")
    print(f"  Pushed:      {data.get('pushed_at', 'N/A')}")
    print(f"  License:     {data.get('license', {}).get('spdx_id', '(none)') if data.get('license') else '(none)'}")
    print(f"  Topics:      {', '.join(data.get('topics', [])) or '(none)'}")
    print(f"  URL:         {data.get('html_url', 'N/A')}")
    print(f"  Clone URL:   {data.get('clone_url', 'N/A')}")
    print(f"  SSH URL:     {data.get('ssh_url', 'N/A')}")
    print()
