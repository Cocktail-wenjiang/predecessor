import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "你记忆深处的ta",
  description: "AI 编程助手，支持工具调用、文件操作、Shell 执行和记忆驱动对话。"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
