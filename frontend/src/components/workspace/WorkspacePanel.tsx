"use client";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "@radix-ui/react-tabs";
import { FolderTree, Code2, Terminal, History } from "lucide-react";
import { useAppStore } from "@/store";
import { FileTree } from "./FileTree";
import { FileEditor } from "./FileEditor";
import { ShellTerminal } from "./ShellTerminal";
import { ToolHistory } from "./ToolHistory";

export function WorkspacePanel() {
  const rightPanelTab = useAppStore((s) => s.rightPanelTab);
  const setRightPanelTab = useAppStore((s) => s.setRightPanelTab);

  const tabs = [
    { id: "files" as const, label: "文件", icon: FolderTree },
    { id: "editor" as const, label: "编辑器", icon: Code2 },
    { id: "terminal" as const, label: "终端", icon: Terminal },
    { id: "history" as const, label: "历史", icon: History }
  ];

  return (
    <div className="glass-panel relative z-10 flex w-[360px] shrink-0 flex-col rounded-[30px] overflow-hidden">
      <Tabs value={rightPanelTab} onValueChange={(v) => setRightPanelTab(v as typeof rightPanelTab)} className="flex flex-col h-full">
        <TabsList className="flex shrink-0 gap-1 px-4 pt-4 pb-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = rightPanelTab === tab.id;
            return (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs transition ${
                  isActive
                    ? "bg-[var(--card-strong)] shadow-sm text-[var(--text)]"
                    : "text-[var(--text-faint)] hover:text-[var(--text-soft)]"
                }`}
              >
                <Icon className="h-3 w-3" />
                {tab.label}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="files" className="flex-1 overflow-auto">
          <FileTree />
        </TabsContent>
        <TabsContent value="editor" className="flex-1 overflow-hidden">
          <FileEditor />
        </TabsContent>
        <TabsContent value="terminal" className="flex-1 overflow-auto">
          <ShellTerminal />
        </TabsContent>
        <TabsContent value="history" className="flex-1 overflow-auto">
          <ToolHistory />
        </TabsContent>
      </Tabs>
    </div>
  );
}
