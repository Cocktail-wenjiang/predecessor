"""
Extract WeChat SQLCipher key from WeChatAppEx.exe using pymem with PID.
"""
import pymem
import pymem.process
import hashlib
import sys
import re

def main():
    # Find WeChatAppEx processes
    candidates = []
    for proc in pymem.process.list_processes():
        try:
            name = proc.szExeFile.decode() if isinstance(proc.szExeFile, bytes) else str(proc.szExeFile)
            if 'wechatappex' in name.lower():
                candidates.append((proc.th32ProcessID, name))
        except:
            pass

    if not candidates:
        print("ERROR: No WeChatAppEx found")
        sys.exit(1)

    print(f"Found {len(candidates)} WeChatAppEx processes: {candidates}")

    # Try attaching to each process, starting with largest PID
    for pid, name in sorted(candidates, key=lambda x: x[0]):
        print(f"\n=== Trying PID={pid} ===")
        try:
            pm = pymem.Pymem()
            pm.open_process_from_id(pid)
            print(f"Successfully attached to PID={pid}")

            # List modules
            for mod in pm.list_modules():
                mn = mod.name.decode() if isinstance(mod.name, bytes) else str(mod.name)
                print(f"  Module: {mn}, base=0x{mod.lpBaseOfDll:X}, size={mod.SizeOfImage}")

            # Search for key pattern in each module
            all_candidates = set()

            for mod in pm.list_modules():
                mn = mod.name.decode() if isinstance(mod.name, bytes) else str(mod.name)
                if '.exe' in mn.lower() and 'wechat' in mn.lower():
                    print(f"\nScanning {mn} module...")
                    mod_base = mod.lpBaseOfDll
                    mod_size = mod.SizeOfImage

                    chunk_size = 0x100000
                    offset = 0

                    while offset < mod_size:
                        try:
                            read_size = min(chunk_size, mod_size - offset)
                            data = pm.read_bytes(mod_base + offset, read_size)

                            # Find 32-byte hex strings (64 chars)
                            for m in re.finditer(b'[0-9a-fA-F]{64}', data):
                                key = m.group().decode('ascii').lower()
                                all_candidates.add(key)

                            # Also find 16-byte hex strings (32 chars)
                            for m in re.finditer(b'[0-9a-fA-F]{32}', data):
                                key = m.group().decode('ascii').lower()
                                all_candidates.add(key)

                            offset += read_size
                            if offset % (20 * chunk_size) == 0:
                                print(f"  {100*offset/mod_size:.0f}%")
                        except:
                            offset += chunk_size
                            continue

                    print(f"Found {len(all_candidates)} candidates total")

            # Try the db_storage/message/message_0.db directly
            print("\n=== Trying to decrypt message_0.db ===")

            db_path = "E:/xwechat_files/wxid_vuzb55hxs40022_07eb/db_storage/message/message_0.db"

            import sqlcipher3

            tested = 0
            for key in sorted(all_candidates):
                try:
                    conn = sqlcipher3.connect(db_path)
                    # SQLCipher default page size/key settings
                    cursor = conn.cursor()
                    cursor.execute(f"PRAGMA key = \"x'{key}'\"")
                    cursor.execute("PRAGMA cipher_page_size = 4096")
                    cursor.execute("PRAGMA kdf_iter = 4000")
                    cursor.execute("PRAGMA cipher_hmac_algorithm = HMAC_SHA1")
                    cursor.execute("PRAGMA cipher_kdf_algorithm = PBKDF2_HMAC_SHA1")
                    cursor.execute("SELECT count(*) FROM sqlite_master")
                    cursor.fetchone()
                    print(f"SUCCESS! Key = {key}")
                    with open('wechat_db_key.txt', 'w') as f:
                        f.write(key)
                    sys.exit(0)
                except Exception as e:
                    tested += 1
                    if tested % 100 == 0:
                        print(f"  Tested {tested} keys...")
                    continue

            print(f"Tested {tested} keys, none worked")

            # Only try the largest PID (main process)
            break

        except Exception as e:
            print(f"Error with PID={pid}: {e}")
            continue

if __name__ == '__main__':
    main()
