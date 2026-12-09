"""Prepare a fresh, inert counted-phase pilot from the 4d6891fa qualification recipe.

Read the named recipe only. This never runs the source or any prepared command.
"""

import argparse
import os
import shutil
import subprocess
from pathlib import Path

INPUTS = """
run.sh launch.sh summarize.py verify-postgres.py partition.py partition-rules.json
receipt_plugin.py browser_observe.py expected-collection.ids predecessor-collection.ids
staged-wire-181.py preview-setup.sh preview-check.sql readiness-setup.sh playwright-node.sh
compare-ruff.py audit-lint-format.py render-receipt.py inherited-ruff.log
""".split()


def replace(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"reviewed recipe anchor not found exactly once: {old[:100]!r}")
    return text.replace(old, new)


def splice(text, start, end, new):
    first, last = text.index(start), text.index(end)
    if first >= last or text.count(start) != 1 or text.count(end) != 1:
        raise ValueError(f"unexpected position or count for {start!r}, {end!r}")
    return text[:first] + new + text[last:]


def patch_run(text):
    text = replace(
        text,
        'cd "$W" || exit 99',
        '''cd "$W" || exit 99
[[ "${1:-}" = --quiet-synthetic-pilot && ! -e "$R/started.utc" ]] || exit 88
[[ "$(git branch --show-current)" = "$(<"$R/reviewed-branch")" ]] || exit 90
[[ "$(git rev-parse HEAD)" = "$(<"$R/reviewed-candidate.sha")" ]] || exit 90
source "$R/counted_phases.sh"
QUAL_PYTHON="$W/.venv/bin/python"''',
    )
    text = text.replace('+%FT%TZ > "$R/$name.', '+%FT%T.%NZ > "$R/$name.')
    text = replace(
        text,
        ' && test "$(git branch --show-current)" = qualify-assistant-4d68-retry && '
        'test "$(git rev-parse integration/preview-performance)" = "$(cat "$1/candidate.sha")"',
        ' && test "$(git branch --show-current)" = "$(cat "$1/reviewed-branch")"',
    )
    text = splice(
        text,
        "printf '%s\\n' 4d6891fa",
        '[ -z "$(git status --porcelain)" ]',
        'cp -- "$R/reviewed-candidate.sha" "$R/candidate.sha"\n',
    )
    text = replace(text, '[ "$(git branch --show-current)" = qualify-assistant-4d68-retry ] || exit 90\n', "")
    text = replace(
        text,
        'test "$(git merge-base "$1" HEAD)" = "$1"; '
        'test "$(git rev-parse integration/preview-performance)" = "$(git rev-parse HEAD)"',
        'git merge-base --is-ancestor "$1" HEAD',
    )
    text = splice(
        text,
        '(cd "$R" && sha256sum readiness-setup.sh',
        'env | sort > "$R/environment-before-db.txt"',
        """(cd "$R" && sha256sum *.py *.sh preview-check.sql partition-rules.json inherited-ruff.log \
 predecessor-collection.ids expected-collection.ids reviewed-focus.ids worktree.path \
 reviewed-candidate.sha reviewed-branch) | sed "s@  @  $R/@" > "$R/launchers.sha256" || exit 92
""",
    )
    text = replace(text, "# No focused result is included in counted phase totals.", "# Collect affected selectors.")
    text = splice(
        text,
        "step affected-browser-preflight timeout ",
        "step frontend-tests ",
        """grep '^tests/.*::' "$R/affected-browser-collect.stdout" > "$R/live-focus.ids" || exit 21
""",
    )
    start = 'sha256sum "$R"/python-*.ids '
    if text.count(start) != 1 or not text.endswith('exit "$(<"$R/staged-wire-181.exit")"\n'):
        raise ValueError("unexpected original counted-suite tail")
    return (
        text[: text.index(start)]
        + """grep '^tests/.*::' "$R/collect-all.stdout" > "$R/live-full.ids" || exit 11
step counted-plan "$QUAL_PYTHON" -P "$R/count_preflight.py" "$R/expected-collection.ids" \\
  "$R/reviewed-focus.ids" plan "$R/partition.json" "$R/live-full.ids" "$R/live-focus.ids" || exit 11
cp "$R/counted-plan.stdout" "$R/promoted.json"
step counted-materialize env PYTHONPATH="$R" "$QUAL_PYTHON" -P "$R/emit-phase-ids.py" "$R" || exit 11
sha256sum "$R"/python-*.ids "$R/promoted.json" "$R/partition.json" "$R/collection-additions.ids" \\
  "$R/live-full.ids" "$R/live-focus.ids" > "$R/partition.sha256" || exit 11
run_staged_wire() {
  step staged-wire-181 timeout --signal=TERM --kill-after=30s 600 env PYTHONPATH="$stage/src" \\
    "$stage/.venv/bin/python" -u -P "$R/staged-wire-181.py" "$R"
}
for check in preview-stage-inputs-unchanged preview-sterile-rebuild preview-digests; do
  [ -f "$R/$check.exit" ] && [ "$(<"$R/$check.exit")" = 0 ] || exit 27
done
mkdir -p "$R/pytest" || exit 13
pyrc=0
run_counted_python || pyrc=$?
printf '%s\\n' "$pyrc" > "$R/python-all.exit"
exit "$pyrc"
"""
    )


def patch_summary(text):
    text = replace(
        text,
        'partition_path = root / "partition.json"',
        'phases[1:1] = ["python-affected-serial", "python-affected-worker"]\npartition_path = root / "promoted.json"',
    )
    text = replace(
        text,
        '        if worker_ids != {None} and phase != "python-rest" or phase == "python-rest" '
        'and worker_ids not in ({"gw0"}, {"gw1"}):',
        """        distributed = phase in ("python-rest", "python-affected-worker")
        if worker_ids not in (({"gw0"}, {"gw1"}) if distributed else ({None},)):""",
    )
    text = replace(
        text,
        'if phase != "python-rest")',
        'if phase not in ("python-rest", "python-affected-worker"))',
    )
    text = replace(
        text, 'case["phase"] == "python-resource-serial"', 'case["phase"] == expected_phase.get(case["nodeId"])'
    )
    text = replace(
        text,
        "    affected-browser-collect affected-browser-preflight affected-browser-preflight-audit affected-frontend",
        "    affected-browser-collect counted-plan counted-materialize counted-manifest-before\n"
        "    counted-early-audit counted-full-audit affected-frontend",
    )
    return replace(
        text,
        "Subset of the serial phase, counted once; the separate affected browser preflight is excluded.",
        "Subset of the serial ownership family, including early affected cases; counted once.",
    )


def prepare(source, target, worktree):
    base = Path(__file__).parent
    target = target.resolve()
    if target.is_relative_to(source.resolve()) or target.is_relative_to(worktree.resolve()):
        raise ValueError("target must be private and outside both source receipts and the worktree")

    def git(*args):
        return subprocess.check_output(["git", "-C", str(worktree), *args], text=True).strip()

    branch = git("branch", "--show-current")
    if branch != "qualification-runtime-research":
        raise ValueError("pilot is restricted to the qualification-runtime-research branch")
    candidate = git("rev-parse", "HEAD")
    run = patch_run((source / "run.sh").read_text())
    summary = patch_summary((source / "summarize.py").read_text())
    launch = replace((source / "launch.sh").read_text(), '"$R/run.sh" >', '"$R/run.sh" "$@" >')
    if (source / "candidate.sha").read_text().strip() != "4d6891fa1891780cbd59032f6762e961fac8e6ba":
        raise ValueError("expected the reviewed 4d6891fa recipe")
    target.mkdir(mode=0o700, parents=False, exist_ok=False)
    for name in INPUTS:
        shutil.copyfile(source / name, target / name)
    shutil.copyfile(source / "affected-browser-preflight.ids", target / "reviewed-focus.ids")
    for name in ("count_preflight.py", "counted_phases.sh", "emit-phase-ids.py"):
        shutil.copyfile(base / name, target / name)
    (target / "run.sh").write_text(run)
    (target / "summarize.py").write_text(summary)
    (target / "launch.sh").write_text(launch)
    render = target / "render-receipt.py"
    render.write_text(
        render.read_text()
        .replace("affected-browser-preflight-audit", "counted-early-audit")
        .replace("all seven disjoint phases", "all counted disjoint phases")
        .replace("Exact candidate ancestry and integration tip", "Exact pilot candidate ancestry")
    )
    (target / "worktree.path").write_text(f"{worktree.resolve()}\n")
    (target / "reviewed-candidate.sha").write_text(f"{candidate}\n")
    (target / "reviewed-branch").write_text(f"{branch}\n")
    (target / "playwright-node.sh").chmod(0o700)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("worktree", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    prepare(args.source, args.target, args.worktree)
    print(f"Prepared {args.target}; no qualification executed.")


if __name__ == "__main__":
    main()
