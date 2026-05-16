import fs from "fs";
import path from "path";
import { prisma } from "./prisma";

export async function ensureDefaultUser() {
  const email = process.env.DEFAULT_USER_EMAIL || "local@predecessor.app";
  const username = process.env.DEFAULT_USER_NAME || "Local User";

  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      username
    }
  });

  await prisma.userPreference.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      theme: "rose",
      emotionalUiEnabled: true,
      autoMemoryEnabled: true,
      streamTransport: "socket"
    }
  });

  return user;
}

export async function ensureDefaultWorkspace(userId: string) {
  const configuredRoot = process.env.DEFAULT_WORKSPACE_ROOT || "./workspace-data";
  const absoluteRoot = path.resolve(process.cwd(), "..", configuredRoot);
  fs.mkdirSync(absoluteRoot, { recursive: true });

  return prisma.workspace.upsert({
    where: {
      userId_name: {
        userId,
        name: "default"
      }
    },
    update: {
      rootPath: absoluteRoot
    },
    create: {
      userId,
      name: "default",
      rootPath: absoluteRoot,
      shell: process.platform === "win32" ? "powershell" : "bash"
    }
  });
}
