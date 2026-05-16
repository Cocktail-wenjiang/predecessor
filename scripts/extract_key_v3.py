"""
Scan all major WeChat modules for SQLCipher key candidates.
Also tries to read key from WeChat config files.
"""
import pymem
import pymem.process
import hashlib
import sys
import re
import os
import json
import sqlcipher3

def scan_module(pm, mod, module_name):
    """Scan a module for potential 32-byte hex keys."""
    candidates = set()
    mod_base = mod.lpBaseOfDll
    mod_size = mod.SizeOfImage

    if mod_size > 500 * 1024 * 1024:
        print(f"  Skipping {module_name} ({mod_size/1024/1024:.0f}MB) - too large")
        return candidates

    print(f"  Scanning {module_name} ({mod_size/1024/1024:.1f}MB)...")

    chunk_size = 0x100000
    offset = 0

    while offset < mod_size:
        try:
            read_size = min(chunk_size, mod_size - offset)
            data = pm.read_bytes(mod_base + offset, read_size)

            # Match 32-byte hex strings (64 chars)
            for m in re.finditer(b'[0-9a-fA-F]{64}', data):
                key = m.group().decode('ascii').lower()
                candidates.add(key)

            # Match 16-byte hex strings
            for m in re.finditer(b'[0-9a-fA-F]{32}', data):
                key = m.group().decode('ascii').lower()
                candidates.add(key)

            offset += read_size
            if mod_size > 10 * chunk_size and offset % (10 * chunk_size) == 0:
                print(f"    {100*offset/mod_size:.0f}%")
        except:
            offset += chunk_size
            continue

    print(f"    Found {len(candidates)} hex strings")
    return candidates

def read_wechat_config():
    """Read WeChat account config for UID/device info."""
    config_dir = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/config"
    keys = set()

    for f in os.listdir(config_dir):
        filepath = os.path.join(config_dir, f)
        try:
            with open(filepath, 'r', encoding='utf-8', errors='ignore') as fh:
                content = fh.read()
            # Find hex strings
            for m in re.finditer(r'[0-9a-fA-F]{32,64}', content):
                keys.add(m.group().lower())
        except:
            pass

    print(f"Found {len(keys)} hex strings in config files")
    return keys

def try_decrypt(db_path, keys):
    """Try each key against the database."""
    print(f"\nTrying {len(keys)} keys against {db_path}...")

    for i, key in enumerate(keys):
        try:
            conn = sqlcipher3.connect(db_path)
            cursor = conn.cursor()
            cursor.execute(f"PRAGMA key = \"x'{key}'\"")
            cursor.execute("PRAGMA cipher_page_size = 4096")
            cursor.execute("PRAGMA kdf_iter = 4000")
            cursor.execute("PRAGMA cipher_hmac_algorithm = HMAC_SHA1")
            cursor.execute("PRAGMA cipher_kdf_algorithm = PBKDF2_HMAC_SHA1")
            cursor.execute("SELECT count(*) FROM sqlite_master")
            cursor.fetchone()
            print(f"SUCCESS! Key = {key}")
            conn.close()
            return key
        except Exception as e:
            err = str(e)
            if "file is not a database" not in err and "encrypted" not in err:
                # Possibly worked with different settings
                pass
            if i % 500 == 0:
                print(f"  {i}/{len(keys)}...")
            continue

    return None

def derive_keys_from_config():
    """Derive potential keys from WeChat config info."""
    keys = set()
    config_dir = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/config"

    for f in os.listdir(config_dir):
        filepath = os.path.join(config_dir, f)
        try:
            with open(filepath, 'r', encoding='utf-8', errors='ignore') as fh:
                content = fh.read()

            # Look for account number patterns
            uin_match = re.search(r'"uin"\s*:\s*(\d+)', content)
            if uin_match:
                uin = uin_match.group(1)
                print(f"Found UIN: {uin}")

                # Common WeChat key derivations
                keys.add(hashlib.md5(uin.encode()).hexdigest())

                # Try UIN-based keys
                uin_int = int(uin)
                keys.add(hashlib.md5(str(uin_int).encode()).hexdigest()[:16])
                keys.add(hashlib.md5(("-" + str(uin_int)).encode()).hexdigest()[:16])

        except:
            pass

    return keys

def main():
    # Step 1: Read config files for keys
    print("=== Step 1: Config files ===")
    config_keys = read_wechat_config()
    derived_keys = derive_keys_from_config()
    all_keys = config_keys | derived_keys
    print(f"Total config-derived keys: {len(all_keys)}")

    # Step 2: Try config-derived keys first
    db_path = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/db_storage/message/message_0.db"
    result = try_decrypt(db_path, sorted(all_keys))
    if result:
        return result

    # Step 3: Scan process memory
    print("\n=== Step 3: Scan process memory ===")

    pid = 1768  # main process from earlier
    all_candidates = set()

    pm = pymem.Pymem()
    pm.open_process_from_id(pid)

    # Scan key modules
    target_modules = ['flue.dll', 'VoipEngine.dll', 'ilink2.dll',
                      'WeChatAppEx.exe', 'xweb_elf.dll', 'WeChatWin.dll']

    for mod in pm.list_modules():
        mn = mod.name.decode() if isinstance(mod.name, bytes) else str(mod.name)
        if any(t.lower() in mn.lower() for t in target_modules):
            candidates = scan_module(pm, mod, mn)
            all_candidates.update(candidates)

    # Also scan flue.dll if found (it's the main WeChat logic DLL)
    for mod in pm.list_modules():
        mn = mod.name.decode() if isinstance(mod.name, bytes) else str(mod.name)
        if 'flue' in mn.lower():
            print(f"\nDeep scanning flue.dll...")
            # Flue.dll is 214MB - scan in larger chunks
            mod_base = mod.lpBaseOfDll
            mod_size = mod.SizeOfImage
            chunk_size = 0x200000  # 2MB

            offset = 0
            while offset < mod_size:
                try:
                    read_size = min(chunk_size, mod_size - offset)
                    data = pm.read_bytes(mod_base + offset, read_size)

                    for m in re.finditer(b'[0-9a-fA-F]{64}', data):
                        all_candidates.add(m.group().decode('ascii').lower())
                    for m in re.finditer(b'[0-9a-fA-F]{32}', data):
                        all_candidates.add(m.group().decode('ascii').lower())

                    offset += read_size
                    if offset % (20 * chunk_size) == 0:
                        print(f"  {100*offset/mod_size:.0f}%")
                except:
                    offset += chunk_size
                    continue

    print(f"\nTotal memory candidates: {len(all_candidates)}")

    # Step 4: Try all memory keys
    result = try_decrypt(db_path, sorted(all_candidates))
    return result

if __name__ == '__main__':
    result = main()
    if result:
        print(f"\n*** SUCCESS: Key = {result} ***")
        with open('wechat_db_key.txt', 'w') as f:
            f.write(result)
    else:
        print("\n*** FAILED to find working key ***")
        # Try different DB settings
        print("\nTrying alternative DB settings...")
