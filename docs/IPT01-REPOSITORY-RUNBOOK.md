# IPT-01 — repository initialization and import

Target: `katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE`. The repository was observed public. Its `main` reference resolves to existing commit `9cb7b654418d388849232c820a56bf51118400cf` (Initial commit; README.md). Size metadata alone does not establish an empty repository. Do not publish proprietary source. The connected interface cannot change visibility. Owner must make the repository private before import. Preserve existing remote history; never force-push or overwrite. No hosting, deployment, live data or payment authorization.

## Local import
The Git bundle includes local `main` at the exact v0.38.0 application/test/migration baseline, plus `feat/ipt-01-repository-controls` for repository governance. Historical generated text logs and evidence directories remain in the source ZIP rather than Git. The manifest identifies excluded files and hashes every imported baseline file. No historical migration is modified. The application version remains 0.38.0; this is repository preparation rather than a feature version bump.

## Owner import on Windows Git Bash (after privacy confirmation)
Install GitHub CLI and authenticate to the owner's account. Extract the delivery package and verify its checksum. From the directory containing `TCDC-IPT-01-v0.38.0.bundle`, execute:

```bash
set -e
REPO=katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE
[ "$(gh repo view "$REPO" --json visibility --jq .visibility)" = PRIVATE ] || { echo 'STOP: repository must be private'; exit 1; }
gh auth setup-git
git clone "https://github.com/$REPO.git" TENTASHIP-DIGITAL-COMMERCE
cd TENTASHIP-DIGITAL-COMMERCE
git fetch origin main
[ "$(git rev-parse origin/main)" = 9cb7b654418d388849232c820a56bf51118400cf ] || { echo 'STOP: remote main changed; reconcile before import'; exit 1; }
git fetch ../TCDC-IPT-01-v0.38.0.bundle refs/heads/main:refs/heads/ipt01-local-baseline refs/heads/feat/ipt-01-repository-controls:refs/heads/ipt01-local-controls
git switch -c feat/ipt-01-import origin/main
git merge --no-ff --no-commit --allow-unrelated-histories ipt01-local-controls
```

The README may produce an add/add conflict because both histories contain it. If the merge reports conflicts, review `git status`. Preserve the existing remote README verbatim in `docs/IPT01-REMOTE-INITIAL-README.md` and use the application README as the root README only after reviewing both:

```bash
git show origin/main:README.md > docs/IPT01-REMOTE-INITIAL-README.md
git show ipt01-local-controls:README.md > README.md
git add README.md docs/IPT01-REMOTE-INITIAL-README.md
git diff --check
git diff --cached ipt01-local-controls --check
# Check the merge delta against the verified imported baseline; five inherited trailing-whitespace lines remain unchanged.
# Stop if any additional unresolved conflicts or unexpected files remain.
[ -z "$(git diff --name-only --diff-filter=U)" ] || exit 1
python scripts/ipt01_source_guard.py
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
git commit -m 'IPT-01: import v0.38.0 and repository acceptance controls'
[ "$(gh repo view "$REPO" --json visibility --jq .visibility)" = PRIVATE ] || exit 1
git push -u origin feat/ipt-01-import
gh pr create --repo "$REPO" --base main --head feat/ipt-01-import --draft --title 'IPT-01: verified v0.38.0 import and acceptance controls' --body 'Local-only source baseline and repository controls; no release authorization.'
```

If merge fails for any reason other than an ordinary reviewed README conflict, stop. Inspect the entire staged diff before commit. No direct push to `main`; no force push. Verify draft PR, remote commits, and actual CI results. The command sequence has not been run against the public remote.

## CI and protection
Workflow is proposed for pull requests and main pushes; matrix Python 3.11/3.13 and Node 22, synthetic loopback-only tests, no secrets, read-only token and no deploy. Action version tags are used provisionally; pin immutable SHAs following review. Hosted execution is not claimed. After import, configure main protection or a ruleset: PR required, required passing CI checks (both matrix jobs), prohibit force pushes/deletions, resolve review conversations, restrict bypass and require review where feasible for owner staffing. Repository plan may limit ruleset features; owner must verify. Do not claim protection until read back. No approval to merge the proposed CI branch or activate production. Preserve all 13 gate classes.
