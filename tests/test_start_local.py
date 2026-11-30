"""Verify the source launcher without installing dependencies or opening a daemon."""

import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(("build_exit", "env_source"), [(0, None), (0, "local"), (0, "override"), (9, "local")])
def test_local_launcher_builds_from_checkout_before_starting_daemon(tmp_path, build_exit, env_source):
    checkout = tmp_path / "checkout"
    (checkout / "scripts").mkdir(parents=True)
    launcher = checkout / "scripts/start-local.sh"
    launcher.write_bytes((ROOT / "scripts/start-local.sh").read_bytes())
    launcher.chmod(0o755)
    if env_source is not None:
        (checkout / ".env").touch()
    env_file = tmp_path / "override.env"
    env_file.touch()
    env = {key: value for key, value in os.environ.items() if key != "UV_ENV_FILE"}
    if env_source == "override":
        env["UV_ENV_FILE"] = str(env_file)

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "timetrace-local").symlink_to("../checkout/scripts/start-local.sh")
    for name in ("uv", "npm"):
        command = bin_dir / name
        command.write_text(
            "#!/usr/bin/env bash\n"
            'printf "%s|%s %s|%s\\n" "$PWD" "${0##*/}" "$*" "${UV_ENV_FILE:-}" >> "$CALLS"\n'
            'if [[ "${0##*/}" == npm && "$1" == run ]]; then exit "$BUILD_EXIT"; fi\n'
        )
        command.chmod(0o755)

    calls = tmp_path / "calls"
    result = subprocess.run(
        ["timetrace-local"],
        cwd=tmp_path,
        env={
            **env,
            "PATH": f"{bin_dir}:{env['PATH']}",
            "CALLS": str(calls),
            "BUILD_EXIT": str(build_exit),
        },
        check=False,
    )
    expected = [
        "uv sync --locked",
        "npm ci --prefix frontend/agenda --include=dev --no-audit --no-fund",
        "npm run build --prefix frontend/agenda",
    ]
    expected = [f"{checkout}|{command}|{env.get('UV_ENV_FILE', '')}" for command in expected]
    if build_exit == 0:
        daemon_env = env.get("UV_ENV_FILE", str(checkout / ".env") if env_source == "local" else "")
        expected.append(f"{checkout}|uv run --no-sync timetrace daemon|{daemon_env}")
    assert result.returncode == build_exit
    assert calls.read_text().splitlines() == expected
