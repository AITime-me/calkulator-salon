"""Refresh the owner-only read model without writing to either database."""
import json
import os
from pathlib import Path
import subprocess

stage = Path(__file__).resolve().parent
folder = stage / 'analytics-data'
target = folder / 'booking.json'
code = (stage / 'read-booking.js').read_text()
result = subprocess.run(
    ['docker', 'exec', '-i', 'tvoe-vremya-production-app', 'node', '-'],
    input=code, text=True, capture_output=True, timeout=30,
)
if result.returncode:
    raise SystemExit('Не удалось обновить онлайн-запись; прежний снимок сохранён.')
snapshot = json.loads(result.stdout)
if not (
    snapshot.get('sourceId') == 'online-zapis-tv-production'
    and snapshot.get('schemaVersion') == 1
    and snapshot.get('status') == 'OK'
    and isinstance(snapshot.get('services'), list)
    and isinstance(snapshot.get('visits'), list)
    and snapshot.get('rowCount') == len(snapshot['services']) + len(snapshot['visits'])
):
    raise SystemExit('Некорректный снимок; прежние данные сохранены.')
folder.mkdir(mode=0o700, exist_ok=True)
if target.exists():
    previous = json.loads(target.read_text())
    snapshot['masterAliases'] = previous.get('masterAliases', {})
    snapshot['schema']['masterAliases'] = ['calculationName', 'bookingName']
tmp = folder / f'booking.{os.getpid()}.tmp'
fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o640)
try:
    with os.fdopen(fd, 'w') as output:
        json.dump(snapshot, output, ensure_ascii=False, separators=(',', ':'))
        output.flush()
        os.fsync(output.fileno())
    tmp.replace(target)
finally:
    tmp.unlink(missing_ok=True)
print(json.dumps({key: snapshot[key] for key in ('sourceId', 'fetchedAt', 'status', 'schemaVersion', 'rowCount')}))
