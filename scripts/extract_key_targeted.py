"""
Targeted WeChat DB key extraction for WeChatAppEx.exe (WeChat v4+).
Strategy: Look for the key in memory near database-related strings.
Also tries to derive key from known WeChat encryption algorithms.
"""
import pymem
import re
import hashlib
import sqlcipher3
import os
import sys
import struct

DB_PATH = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/db_storage/message/message_0.db"
BACKUP_DIR = "E:/xwechat_files/Backup/wxid_vuzb55hxs40022"

def search_bytes(pm, base, size, pattern):
    """Search for byte pattern in memory region, return list of offsets."""
    offsets = []
    chunk_size = 0x200000
    offset = 0
    while offset < size:
        try:
            rs = min(chunk_size, size - offset)
            data = pm.read_bytes(base + offset, rs)
            pos = 0
            while True:
                pos = data.find(pattern, pos)
                if pos == -1:
                    break
                offsets.append(base + offset + pos)
                pos += 1
            offset += rs
        except:
            offset += chunk_size
    return offsets

def extract_nearby(pm, addr, before=512, after=256):
    """Read bytes around an address."""
    start = addr - before
    size = before + after
    try:
        return pm.read_bytes(start, size)
    except:
        return b''

def extract_hex_keys(data):
    """Extract all hex strings of length 32 or 64 from data."""
    keys = set()
    for m in re.finditer(b'\W([0-9a-fA-F]{32})\W', data):
        keys.add(m.group(1).decode('ascii').lower())
    for m in re.finditer(b'\W([0-9a-fA-F]{64})\W', data):
        keys.add(m.group(1).decode('ascii').lower())
    for m in re.finditer(b'([0-9a-fA-F]{32})(?:\x00|$)', data):
        keys.add(m.group(1).decode('ascii').lower())
    for m in re.finditer(b'([0-9a-fA-F]{64})(?:\x00|$)', data):
        keys.add(m.group(1).decode('ascii').lower())
    return keys

def try_key(key_hex):
    """Try key with all common SQLCipher params."""
    configs = [
        (4096, 4000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
        (4096, 64000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
        (4096, 256000, "HMAC_SHA512", "PBKDF2_HMAC_SHA512"),
        (1024, 4000, "HMAC_SHA1", "PBKDF2_HMAC_SHA1"),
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
            c.fetchone()
            conn.close()
            return True
        except:
            continue
    return False

def read_config_info():
    """Extract all account info from config files."""
    vals = set()
    config_dir = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/config"
    if not os.path.isdir(config_dir):
        return vals

    for fn in os.listdir(config_dir):
        fp = os.path.join(config_dir, fn)
        try:
            with open(fp, 'rb') as f:
                data = f.read()
            # Try as text
            for m in re.finditer(b'wxid_[a-zA-Z0-9]+', data):
                vals.add(m.group().decode())
            for m in re.finditer(b'\d{5,15}', data):
                vals.add(m.group().decode())
            vals.update(extract_hex_keys(data))
        except:
            pass
    return vals

def derive_wechat_key_v4(uin, uid):
    """WeChat v4.x key derivation attempts."""
    keys = set()

    # WeChat PC v4+ uses a new key derivation
    # Try various combinations
    combos = []

    if uin:
        uin_bytes = uin.encode() if isinstance(uin, str) else str(uin).encode()
        # Method: MD5 of UIN
        combos.append(hashlib.md5(uin_bytes).hexdigest())
        # Common prefix derivations
        for prefix in [b'', b'0', b'1', b'WeChat', b'wx']:
            m = hashlib.md5()
            m.update(prefix + uin_bytes)
            combos.append(m.hexdigest())
            combos.append(m.hexdigest()[:32])

    if uid:
        uid_bytes = uid.encode() if isinstance(uid, str) else str(uid).encode()
        m = hashlib.md5()
        m.update(uid_bytes)
        combos.append(m.hexdigest())
        combos.append(m.hexdigest()[:32])

    # Try UIN as integer
    for v in [uid, uin]:
        if not v:
            continue
        v_str = v if isinstance(v, str) else str(v)
        # Remove non-digits
        digits = ''.join(c for c in v_str if c.isdigit())

        if digits:
            d = int(digits)
            # Common WeChat key derived from negated UIN
            neg = -d
            for b in [struct.pack('<i', d), struct.pack('<Q', d),
                      struct.pack('<i', neg), struct.pack('<q', neg)]:
                m = hashlib.md5()
                m.update(b)
                keys.add(m.hexdigest())
                keys.add(m.hexdigest()[:32])
                keys.add(m.hexdigest()[:16])
                keys.add(m.hexdigest()[:7])

    for c in combos:
        keys.add(c)
        keys.add(c[:32])
        keys.add(c[:16])

    return keys

def main():
    # Step 1: Read config
    print("Step 1: Reading config...")
    config_vals = read_config_info()
    uin = None
    for v in config_vals:
        if v.isdigit() and len(v) >= 5:
            uin = v
            print(f"  Possible UIN: {v}")
            break

    uid = "wxid_vuzb55hxs40022"
    print(f"  UID: {uid}, UIN: {uin}")

    # Step 2: Derive keys
    print("\nStep 2: Deriving keys...")
    derived = derive_wechat_key_v4(uin, uid)
    print(f"  Derived {len(derived)} keys")

    # Also add config hex keys
    for v in config_vals:
        if re.match(r'^[0-9a-fA-F]{32,64}$', v):
            derived.add(v.lower())
            derived.add(v.lower()[:32])
            derived.add(v.lower()[:16])

    print(f"  Total config keys: {len(derived)}")

    # Step 3: Try derived keys
    print("\nStep 3: Trying keys...")
    for i, key in enumerate(sorted(derived)):
        if try_key(key):
            print(f"\n*** FOUND KEY: {key} ***")
            with open('wechat_db_key.txt', 'w') as f:
                f.write(key)
            return key
        if i % 50 == 0:
            print(f"  {i}/{len(derived)}")

    # Step 4: Memory scan
    print("\nStep 4: Memory scan for hex keys...")
    pid = 1768
    pm = pymem.Pymem()
    pm.open_process_from_id(pid)

    # Find flue.dll (main WeChat module)
    flue_base, flue_size = None, None
    for mod in pm.list_modules():
        mn = mod.name.decode() if isinstance(mod.name, bytes) else str(mod.name)
        if 'flue' in mn.lower():
            flue_base = mod.lpBaseOfDll
            flue_size = mod.SizeOfImage
            print(f"  Found {mn}: base=0x{flue_base:X}, size={flue_size/1024/1024:.0f}MB")

    if flue_base:
        # Search for database-related strings
        markers = [
            b'WCDB_Contact.sqlite',
            b'message_0.db',
            b'sqlite_master',
            b'PRAGMA key',
            b'page_size',
            b'DBKey',
            b'dbkey',
            b'encrypt',
        ]

        all_memory_keys = set()

        for marker in markers:
            print(f"\n  Searching for '{marker}'...")
            offsets = search_bytes(pm, flue_base, flue_size, marker)
            print(f"    Found {len(offsets)} occurrences")
            for addr in offsets[:20]:  # Only check first 20
                nearby = extract_nearby(pm, addr, before=256, after=256)
                keys = extract_hex_keys(nearby)
                all_memory_keys.update(keys)

        print(f"\n  Memory keys: {len(all_memory_keys)}")

        # Try memory keys
        print("\nStep 5: Trying memory keys...")
        for i, key in enumerate(sorted(all_memory_keys)):
            if len(key) not in (16, 32, 64):
                continue
            if try_key(key):
                print(f"\n*** FOUND KEY: {key} ***")
                with open('wechat_db_key.txt', 'w') as f:
                    f.write(key)
                return key
            if i % 100 == 0:
                print(f"  {i}/{len(all_memory_keys)}")

    print("\n*** No key found ***")

    # As final attempt, try brute force with common numeric UIN-based keys
    if uin:
        print(f"\nStep 6: Brute force near UIN={uin}...")
        uin_int = int(uin)
        for offset in range(-1000, 1000):
            test = uin_int + offset
            neg = -test
            for n in [test, neg]:
                for fmt in ['<i', '<Q']:
                    try:
                        b = struct.pack(fmt, n)
                        m = hashlib.md5()
                        m.update(b)
                        key = m.hexdigest()[:7]  # WeChat uses 7-char keys
                        raw_key = hashlib.md5(key.encode()).hexdigest()
                        if try_key(raw_key):
                            print(f"\n*** FOUND: {raw_key} (derived from {n}, fmt={fmt}) ***")
                            return raw_key
                    except:
                        pass
            if offset % 200 == 0:
                print(f"  offset={offset}")

    return None

if __name__ == '__main__':
    main()
