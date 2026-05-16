"""
Extract WeChat SQLCipher key from running WeChatAppEx.exe process memory.
Uses pymem to scan process memory for the database encryption key.
"""
import pymem
import pymem.process
import struct
import hashlib
import sys

def find_wechat_process():
    """Find the main WeChatAppEx process (largest working set)."""
    candidates = []
    for proc in pymem.process.list_processes():
        try:
            if proc.szExeFile and 'wechatappex' in proc.szExeFile.lower():
                candidates.append(proc)
        except:
            pass
    if not candidates:
        return None
    # Return the one with the highest th32ProcessID (usually the main one)
    candidates.sort(key=lambda p: p.th32ProcessID)
    return candidates[0]

def try_extract_key_from_memory(pm, module_base, module_size):
    """Scan WeChat module memory for SQLCipher key patterns."""
    print(f"Scanning memory from 0x{module_base:X}, size={module_size}")

    # Read in chunks to avoid memory issues
    chunk_size = 0x100000  # 1MB chunks
    offset = 0
    candidates = set()

    while offset < module_size:
        try:
            read_size = min(chunk_size, module_size - offset)
            data = pm.read_bytes(module_base + offset, read_size)

            # Search for hex strings that look like SQLCipher keys (64 hex chars = 32 bytes)
            # WeChat uses a key derived from IMEI+UIN, typically stored as hex
            for i in range(0, len(data) - 64):
                chunk = data[i:i+64]
                try:
                    s = chunk.decode('ascii')
                    if s.isalnum() and len(s) == 64 and all(c in '0123456789abcdefABCDEF' for c in s):
                        candidates.add(s.lower())
                except:
                    pass

            offset += read_size

            if offset % (10 * chunk_size) == 0:
                print(f"  Progress: {offset}/{module_size} ({100*offset/module_size:.1f}%)")

        except Exception as e:
            offset += chunk_size
            continue

    print(f"Found {len(candidates)} candidate hex keys")
    return list(candidates)

def wechat_key_derivation(uid, device_id):
    """Attempt WeChat's key derivation algorithm."""
    # Common WeChat key derivations
    candidates = []

    # Method 1: MD5(IMEI + UIN)[:7]
    if uid and device_id:
        s = f"{device_id}{uid}"
        k = hashlib.md5(s.encode()).hexdigest()[:7]
        candidates.append(k)

    # Method 2: Direct hex
    candidates.append(uid)

    return candidates

def main():
    print("Looking for WeChatAppEx process...")
    proc = find_wechat_process()
    if not proc:
        print("ERROR: WeChatAppEx.exe not found!")
        sys.exit(1)

    print(f"Found WeChatAppEx PID={proc.th32ProcessID}")

    pm = pymem.Pymem("WeChatAppEx.exe")

    # Get main module info
    main_module = None
    for mod in pm.list_modules():
        if mod.name and 'wechat' in mod.name.lower():
            main_module = mod
            break

    if not main_module:
        print("ERROR: Could not find WeChat module")
        sys.exit(1)

    print(f"Module: {main_module.name}, base=0x{main_module.lpBaseOfDll:X}, size={main_module.SizeOfImage}")

    candidates = try_extract_key_from_memory(pm, main_module.lpBaseOfDll, main_module.SizeOfImage)

    if candidates:
        print(f"\nTop key candidates (first 20):")
        for c in candidates[:20]:
            print(f"  {c}")
    else:
        print("No hex keys found in main module, trying heap...")
        # Try reading from specific known offsets or search entire process

    # Also try the WeChatAppEx module (the .exe itself)
    for mod in pm.list_modules():
        if mod.name and 'wechatappex' in mod.name.lower():
            print(f"\nScanning {mod.name}...")
            candidates2 = try_extract_key_from_memory(pm, mod.lpBaseOfDll, mod.SizeOfImage)
            candidates.extend(candidates2)

    # Save all candidates
    with open('wechat_keys.txt', 'w') as f:
        for c in set(candidates):
            f.write(f"{c}\n")

    print(f"\nSaved {len(set(candidates))} unique candidates to wechat_keys.txt")

if __name__ == '__main__':
    main()
