"""
Extract WeChat SQLCipher key from running WeChatAppEx.exe process memory.
"""
import pymem
import sys
import os

# Fix - print all processes with wechat-like names first
print("=== Listing all processes ===")
all_procs = pymem.process.list_processes()
for proc in all_procs:
    try:
        name = proc.szExeFile.decode() if isinstance(proc.szExeFile, bytes) else str(proc.szExeFile)
        if 'wechat' in name.lower():
            print(f"PID={proc.th32ProcessID}, name={name}")
    except:
        pass

print("\n=== All process names ===")
for proc in all_procs:
    try:
        name = proc.szExeFile.decode() if isinstance(proc.szExeFile, bytes) else str(proc.szExeFile)
        if name:
            print(f"PID={proc.th32ProcessID}, name={name}")
    except:
        pass
