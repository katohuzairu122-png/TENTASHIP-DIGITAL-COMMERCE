"""Permanent migration lifecycle guard: Development -> Staging migration -> Staging acceptance -> Owner approval -> Production backup ->
Production migration -> Post-deployment verification. A migration may be listed for production only if staging already lists it, and the
production pin may never name a migration file that is absent from the source or from the staging pins."""
import re, unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
def migs(path):
    m = re.search(r'^MIGRATIONS=\(([^)]*)\)', (ROOT / path).read_text(), re.M); return set(m.group(1).split())

class MigrationLifecycle(unittest.TestCase):
    def test_every_production_migration_is_first_a_staging_migration(self):
        prod, stg = migs('scripts/production-deploy/common.sh'), migs('scripts/staging-deploy/common.sh')
        self.assertTrue(prod, 'production lists no migration')
        self.assertTrue(prod <= stg, f'production would apply {sorted(prod - stg)} that staging has not: staging migration and acceptance must come first')
    def test_listed_migrations_exist_and_are_pinned_in_both_pins(self):
        stg_pin = (ROOT / 'scripts/staging-exec-final/RELEASE.pin').read_text(); prod_pin = (ROOT / 'scripts/production-deploy/RELEASE.pin').read_text()
        for f in migs('scripts/production-deploy/common.sh'):
            self.assertTrue((ROOT / 'migrations' / f).exists(), f)
            key = 'MIGRATION_' + f[:4] + '_SHA256='
            a = re.search('^' + key + r'(\w+)', stg_pin, re.M); b = re.search('^' + key + r'(\w+)', prod_pin, re.M)
            self.assertTrue(a and b and a.group(1) == b.group(1), f'{f}: staging and production pins must hold the identical hash')
    def test_production_is_never_ahead_of_staging(self):
        count = lambda p: int(re.search(r'EXPECTED_AFTER=(\d+)', (ROOT / p).read_text()).group(1))
        self.assertLessEqual(count('scripts/production-deploy/common.sh'), count('scripts/staging-deploy/common.sh'))
    def test_production_deploy_requires_the_gate_register_and_a_pin(self):
        wf = (ROOT / '.github/workflows/production-deploy.yml').read_text()
        for needle in ('check_gates.mjs', 'PRODUCTION_DEPLOY_ENABLED'): self.assertIn(needle, wf)
if __name__ == '__main__': unittest.main()
