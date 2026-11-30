#!/usr/bin/env python3
"""
apply_migration_004.py — اجرای migration 004 روی Turso از طریق HTTP /v2/pipeline.
متغیرهای محیطی: TURSO_DATABASE_URL (libsql://... یا https://...) و TURSO_AUTH_TOKEN.
idempotent: خطای duplicate column / already exists → skip. خروجی: applied/skipped/failed.
"""
import json
import os
import sys
import urllib.request

def load_env(path):
    env = {}
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                k, v = line.split('=', 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    except FileNotFoundError:
        pass
    return env

def main():
    env = load_env('/home/z/my-project/scripts/.env')
    db_url = os.environ.get('TURSO_DATABASE_URL') or env.get('TURSO_DATABASE_URL', '')
    token = os.environ.get('TURSO_AUTH_TOKEN') or env.get('TURSO_AUTH_TOKEN', '')
    if not db_url or not token:
        print('ERROR: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN not configured')
        sys.exit(2)
    base = db_url[9:] if db_url.startswith('libsql://') else db_url.rstrip('/')
    endpoint = f'https://{base}/v2/pipeline' if not base.startswith('http') else f'{base.rstrip("/")}/v2/pipeline'

    sql_path = os.path.join(os.path.dirname(__file__), '..', 'deploy', 'turso', 'migrations', '004_quant_oracle_v4.sql')
    with open(sql_path) as f:
        raw = f.read()
    statements = []
    for chunk in raw.split(';'):
        stmt = '\n'.join(l for l in chunk.splitlines() if not l.strip().startswith('--')).strip()
        if stmt:
            statements.append(stmt)
    print(f'{len(statements)} statements')

    body = {
        'requests': [
            {'type': 'execute', 'stmt': {'sql': s, 'args': []}} for s in statements
        ] + [{'type': 'close'}],
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(body).encode(),
        headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'},
        method='POST',
    )
    applied, skipped, failed = [], [], []
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.load(resp)
        results = payload.get('results', [])
        for stmt, res in zip(statements, results):
            r = res.get('response', {})
            if r.get('type') == 'error':
                msg = r.get('message', '')
                if 'duplicate' in msg.lower() or 'already exists' in msg.lower():
                    skipped.append(stmt[:60])
                else:
                    failed.append((stmt[:60], msg))
            else:
                applied.append(stmt[:60])
    except urllib.error.HTTPError as e:
        print(f'HTTP ERROR {e.code}: {e.read().decode()[:300]}')
        sys.exit(1)

    print(f'applied={len(applied)} skipped={len(skipped)} failed={len(failed)}')
    for s, m in failed:
        print('FAILED:', s, '→', m)
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
