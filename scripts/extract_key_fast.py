"""
Optimized WeChat DB key extraction for WeChatAppEx.exe (WeChat v4+).
Scans specific memory regions and tries key derivations.
"""
import pymem
import re
import hashlib
import sqlcipher3
import os
import sys

DB_PATH = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/db_storage/message/message_0.db"
CONFIG_DIR = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/config"

def find_string_in_memory(pm, mod_base, mod_size, pattern_b, context=200):
    """Find a pattern and return surrounding bytes."""
    results = []
    chunk_size = 0x100000
    offset = 0
    while offset < mod_size:
        try:
            read_size = min(chunk_size, mod_size - offset)
            data = pm.read_bytes(mod_base + offset, read_size)
            idx = 0
            while True:
                idx = data.find(pattern_b, idx)
                if idx == -1:
                    break
                start = max(0, idx - context)
                end = min(len(data), idx + len(pattern_b) + context)
                results.append(data[start:end])
                idx += 1
            offset += read_size
        except:
            offset += chunk_size
    return results

def extract_hex_keys(data, min_len=32, max_len=64):
    """Extract all hex strings from binary data."""
    keys = set()
    for m in re.finditer(b'[0-9a-fA-F]{%d,%d}' % (min_len, max_len), data):
        keys.add(m.group().decode('ascii').lower())
    return keys

def read_config():
    """Read WeChat config for account info."""
    info = {}
    for f in os.listdir(CONFIG_DIR):
        fp = os.path.join(CONFIG_DIR, f)
        try:
            with open(fp, 'r', encoding='utf-8', errors='ignore') as fh:
                content = fh.read()
            for m in re.finditer(r'"[^"]+":\s*"?([^",\s}]+)"?', content):
                info[f"{f}:{m.group(0)[:50]}"] = m.group(1)
        except:
            pass
    return info

def derive_keys_from_info(info):
    """Derive potential DB keys from account info."""
    keys = set()
    uin = None
    uid = None

    for k, v in info.items():
        if 'uin' in k.lower() and v.isdigit():
            uin = v
        if 'uid' in k.lower() or 'username' in k.lower() or 'wxid' in k.lower():
            uid = v

    print(f"UIN candidates: {uin}, UID: {uid}")

    if uin:
        for device in ['1234567890ABCDEF', '', '0000000000000000']:
            s = f"{device}{uin}"
            keys.add(hashlib.md5(s.encode()).hexdigest())

    return keys

def try_key(key_hex, db_path=DB_PATH):
    """Try a key against the SQLCipher database."""
    try:
        conn = sqlcipher3.connect(db_path)
        c = conn.cursor()
        c.execute(f"PRAGMA key = \"x'{key_hex}'\"")
        c.execute("PRAGMA cipher_page_size = 4096")
        c.execute("PRAGMA kdf_iter = 4000")
        c.execute("PRAGMA cipher_hmac_algorithm = HMAC_SHA1")
        c.execute("PRAGMA cipher_kdf_algorithm = PBKDF2_HMAC_SHA1")
        c.execute("SELECT count(*) FROM sqlite_master")
        count = c.fetchone()[0]
        print(f"  SUCCESS with key={key_hex}, tables={count}")
        conn.close()
        return True
    except Exception as e:
        err = str(e)
        if "file is not a database" in err:
            return None  # Wrong settings, try alternatives
        return False

def try_key_variants(key_hex):
    """Try different SQLCipher settings with the same key."""
    configs = [
        # (page_size, kdf_iter, hmac, kdf_algo)
        (4096, 4000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
        (4096, 64000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
        (4096, 256000, "HMAC_SHA512", "PBKDF2_HMAC_SHA512"),
        (1024, 4000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
        (1024, 64000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
        (4096, 4000, "HMAC_SHA256", "PBKDF2_HMAC_SHA256"),
    ]

    for ps, ki, hmac, kdf in configs:
        try:
            conn = sqlcipher3.connect(DB_PATH)
            c = conn.cursor()
            c.execute(f"PRAGMA key = \"x'{key_hex}'\"")
            c.execute(f"PRAGMA cipher_page_size = {ps}")
            c.execute(f"PRAGMA kdf_iter = {ki}")
            c.execute(f"PRAGMA cipher_hmac_algorithm = {hmac}")
            c.execute(f"PRAGMA cipher_kdf_algorithm = {kdf}")
            c.execute("SELECT count(*) FROM sqlite_master")
            count = c.fetchone()[0]
            print(f"  SUCCESS: key={key_hex}, page={ps}, kdf_iter={ki}, hmac={hmac}")
            conn.close()
            return True, key_hex
        except:
            continue
    return False, None

def main():
    print("=== Step 1: Config info ===")
    info = read_config()
    config_keys = set()
    for v in info.values():
        if re.match(r'^[0-9a-fA-F]{32,64}$', v):
            config_keys.add(v.lower())

    derived = derive_keys_from_info(info)
    all_keys = config_keys | derived
    print(f"Config-derived keys: {len(all_keys)}")

    print("\n=== Step 2: Try config keys ===")
    for key in sorted(all_keys):
        ok, result = try_key_variants(key)
        if ok:
            print(f"\n*** FOUND KEY: {result} ***")
            with open('wechat_db_key.txt', 'w') as f:
                f.write(result)
            return result

    print("\n=== Step 3: Memory scan ===")
    pid = 1768
    pm = pymem.Pymem()
    pm.open_process_from_id(pid)

    # Find the right modules
    for mod in pm.list_modules():
        mn = mod.name.decode() if isinstance(mod.name, bytes) else str(mod.name)

        # Only scan modules likely to have the key
        if mn.lower() not in ['wechatappex.exe', 'xweb_elf.dll']:
            continue

        base = mod.lpBaseOfDll
        size = mod.SizeOfImage

        if size > 100 * 1024 * 1024:
            print(f"\n  {mn} is {size/1024/1024:.0f}MB, scanning for key near SQL strings...")
            # Search for SQL-related strings to narrow down key location
            markers = [b'sqlite_master', b'CREATE TABLE', b'chat_', b'message',
                      b'PRAGMA key', b'encrypted', b'WCDB', b'sqlcipher']

            for marker in markers:
                print(f"    Searching for: {marker}")
                regions = find_string_in_memory(pm, base, size, marker, context=500)
                print(f"    Found {len(regions)} occurrences")
                for region in regions:
                    all_keys.update(extract_hex_keys(region, 32, 64))
        else:
            print(f"\n  Scanning {mn} ({size/1024/1024:.1f}MB)...")
            chunk_size = 0x100000
            offset = 0
            while offset < size:
                try:
                    rs = min(chunk_size, size - offset)
                    data = pm.read_bytes(base + offset, rs)
                    all_keys.update(extract_hex_keys(data, 32, 64))
                    offset += rs
                    if offset % (10 * chunk_size) == 0:
                        print(f"    {100*offset/size:.0f}%")
                except:
                    offset += chunk_size

    print(f"\nTotal memory candidates: {len(all_keys)}")

    print("\n=== Step 4: Try memory keys ===")
    for i, key in enumerate(sorted(all_keys)):
        ok, _ = try_key_variants(key)
        if ok:
            with open('wechat_db_key.txt', 'w') as f:
                f.write(key)
            return key
        if i % 100 == 0:
            print(f"  {i}/{len(all_keys)}")

    print("\n*** NO KEY FOUND ***")
    return None

if __name__ == '__main__':
    main()
