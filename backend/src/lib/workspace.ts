import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

const BLOCKED_TOKENS = [
  "rm -rf /",
  "format c:",
  "del /f /s /q c:\\",
  "shutdown",
  "reboot",
  "mkfs",
  "diskpart",
  "cipher /w",
  "takeown /f c:\\"
];

export function resolveWorkspacePath(rootPath: string, requestedPath = ""): string {
  const absoluteRoot = path.resolve(rootPath);
  const absoluteTarget = path.resolve(absoluteRoot, requestedPath);

  if (absoluteTarget !== absoluteRoot && !absoluteTarget.startsWith(`${absoluteRoot}${path.sep}`)) {
    throw new Error("Path escapes workspace root");
  }

  return absoluteTarget;
}

export function listWorkspaceEntries(rootPath: string, requestedPath = "") {
  const targetPath = resolveWorkspacePath(rootPath, requestedPath);
  const entries = fs.readdirSync(targetPath, { withFileTypes: true });

  return entries
    .filter((entry) => entry.name !== ".git" && entry.name !== "node_modules")
    .map((entry) => {
      const absolute = path.join(targetPath, entry.name);
      const stat = fs.statSync(absolute);

      return {
        name: entry.name,
        path: path.relative(rootPath, absolute).replace(/\\/g, "/"),
        kind: entry.isDirectory() ? "directory" : "file",
        size: entry.isDirectory() ? 0 : stat.size,
        modifiedAt: stat.mtime.toISOString()
      };
    });
}

export function readWorkspaceFile(rootPath: string, requestedPath: string) {
  const targetPath = resolveWorkspacePath(rootPath, requestedPath);
  const content = fs.readFileSync(targetPath, "utf8");
  const stat = fs.statSync(targetPath);

  return {
    path: requestedPath.replace(/\\/g, "/"),
    content,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString()
  };
}

export function writeWorkspaceFile(rootPath: string, requestedPath: string, content: string) {
  const targetPath = resolveWorkspacePath(rootPath, requestedPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content, "utf8");
  return {
    ok: true,
    path: requestedPath.replace(/\\/g, "/")
  };
}

export function deleteWorkspaceEntry(rootPath: string, requestedPath: string) {
  const targetPath = resolveWorkspacePath(rootPath, requestedPath);
  const stat = fs.statSync(targetPath);

  if (stat.isDirectory()) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  } else {
    fs.unlinkSync(targetPath);
  }

  return { ok: true };
}

export function searchWorkspace(rootPath: string, query: string) {
  const results: Array<{ path: string; line: number; preview: string }> = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const absolute = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }

      try {
        const content = fs.readFileSync(absolute, "utf8");
        const lines = content.split(/\r?\n/);
        lines.forEach((line, index) => {
          if (line.toLowerCase().includes(query.toLowerCase())) {
            results.push({
              path: path.relative(rootPath, absolute).replace(/\\/g, "/"),
              line: index + 1,
              preview: line.trim().slice(0, 300)
            });
          }
        });
      } catch {
        continue;
      }
    }
  }

  walk(rootPath);
  return results.slice(0, 200);
}

export async function runWorkspaceCommand(rootPath: string, command: string, timeout = 30000) {
  const normalized = command.toLowerCase();
  if (BLOCKED_TOKENS.some((token) => normalized.includes(token))) {
    throw new Error("Blocked dangerous command");
  }

  const { stdout, stderr } = await execAsync(command, {
    cwd: rootPath,
    timeout,
    maxBuffer: 10 * 1024 * 1024,
    shell: process.platform === "win32" ? "powershell.exe" : "/bin/sh"
  });

  return {
    stdout,
    stderr
  };
}
