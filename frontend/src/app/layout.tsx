import type { Metadata } from "next";
import "./globals.css";
import { ThemeLoader } from "@/components/theme/ThemeProvider";

export const metadata: Metadata = {
  title: "你记忆深处的ta",
  description: "AI 编程助手，支持工具调用、文件操作、Shell 执行和记忆驱动对话。"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("predecessor-theme");if(t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme:dark)").matches)){document.documentElement.classList.add("dark")}}catch(e){}})()`,
          }}
        />
      </head>
      <body>
        <ThemeLoader>{children}</ThemeLoader>
      </body>
    </html>
  );
}
