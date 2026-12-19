"""Single source for the number of local SQLite migrations, so upgrade tests do not hardcode it."""
from pathlib import Path

MIGRATION_COUNT = len(list((Path(__file__).resolve().parent.parent / 'migrations').glob('[0-9][0-9][0-9][0-9]_*.sql')))
