import "dotenv/config";
import { prisma } from "./lib/prisma";
import { ensureDefaultUser, ensureDefaultWorkspace } from "./lib/defaults";

async function main() {
  const user = await ensureDefaultUser();
  await ensureDefaultWorkspace(user.id);

  // 不再创建硬编码的虚构 persona。
  // 用户的 persona 应通过 WeChat 导入（ex-skill 管线）从真实聊天记录中生成。
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
