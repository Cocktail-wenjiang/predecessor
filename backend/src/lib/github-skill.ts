import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

interface GitHubRepo {
  name: string;
  full_name: string;
  clone_url: string;
  html_url: string;
  description: string | null;
  default_branch: string;
}

const KEYWORDS = ["前任", "predecessor", "ex", "relationship", "persona", "skill"];

export async function discoverPerkflySkill() {
  const response = await fetch("https://api.github.com/users/perkfly/repos?per_page=100", {
    headers: buildGitHubHeaders()
  });

  if (!response.ok) {
    throw new Error(`Failed to search perkfly repos: ${response.status}`);
  }

  const repos = (await response.json()) as GitHubRepo[];
  const candidates = repos
    .map((repo) => {
      const haystack = `${repo.name} ${repo.description || ""}`.toLowerCase();
      const score = KEYWORDS.reduce((sum, keyword) => sum + (haystack.includes(keyword.toLowerCase()) ? 1 : 0), 0);
      return { repo, score };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);

  return {
    bestMatch: candidates[0]?.repo || null,
    candidates: candidates.map((item) => item.repo)
  };
}

export async function installRepoSkill(repo: GitHubRepo) {
  const baseDir = path.resolve(process.cwd(), "..", "workspace-data", "skills", "perkfly");
  fs.mkdirSync(baseDir, { recursive: true });

  const targetDir = path.join(baseDir, repo.name);
  if (!fs.existsSync(targetDir)) {
    await execAsync(`git clone --depth 1 ${repo.clone_url} "${targetDir}"`, {
      cwd: baseDir,
      shell: process.platform === "win32" ? "powershell.exe" : "/bin/sh"
    });
  }

  const installResult = await installDependencies(targetDir);
  const integrationDir = path.resolve(process.cwd(), "..", "docs", "generated");
  fs.mkdirSync(integrationDir, { recursive: true });
  const manifestPath = path.join(integrationDir, "perkfly-skill-integration.json");

  const manifest = {
    installedAt: new Date().toISOString(),
    repo: repo.full_name,
    repoUrl: repo.html_url,
    localPath: targetDir,
    installResult
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  return {
    ...manifest,
    manifestPath
  };
}

async function installDependencies(targetDir: string) {
  if (fs.existsSync(path.join(targetDir, "pnpm-lock.yaml"))) {
    return execSafe("pnpm install", targetDir);
  }

  if (fs.existsSync(path.join(targetDir, "package.json"))) {
    return execSafe("npm install", targetDir);
  }

  if (fs.existsSync(path.join(targetDir, "requirements.txt"))) {
    return execSafe("python -m pip install -r requirements.txt", targetDir);
  }

  return {
    command: null,
    stdout: "",
    stderr: "",
    note: "No known dependency manifest found"
  };
}

async function execSafe(command: string, cwd: string) {
  const { stdout, stderr } = await execAsync(command, {
    cwd,
    timeout: 180000,
    maxBuffer: 20 * 1024 * 1024,
    shell: process.platform === "win32" ? "powershell.exe" : "/bin/sh"
  });

  return {
    command,
    stdout,
    stderr
  };
}

function buildGitHubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": "predecessor-local-app",
    Accept: "application/vnd.github+json"
  };

  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  return headers;
}
