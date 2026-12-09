# Source from the private qualification supervisor after collection and freeze.
# The supervisor owns "step", staging, cleanup, environmental guards and the terminal verdict.
run_counted_phase() {
  local phase="$1" early="$2" timeout_seconds=14400
  local -a workers=(-n 0) extra=() plugins=(-p receipt_plugin) stop=()
  case "$phase" in
    python-preview-package) plugins+=(-p browser_observe) ;;
    python-affected-worker|python-rest)
      workers=(-n 2 --dist=worksteal --max-worker-restart=0)
      extra+=("TIMETRACE_SPIKE_POSTGRES_WORKER_PORTS=$(<"$R/worker-ports")") ;;
  esac
  if [[ "$early" = yes ]]; then
    stop=(-x)
    timeout_seconds=2400
  fi
  step "$phase" timeout --signal=TERM --kill-after=30s "$timeout_seconds" env \
    "${extra[@]}" PYTHONPATH="$R" TT_RECEIPT_CASES="$R/case-logs/$phase" \
    "$QUAL_PYTHON" -u -P -m pytest "${plugins[@]}" -vv -rs -o junit_logging=all \
    --durations=25 --durations-min=1 "${workers[@]}" "${stop[@]}" \
    --basetemp="$R/pytest/$phase" --junitxml="$R/$phase.xml" "@$R/$phase.ids"
}

run_counted_python() {
  local phase rc=0 first=0
  step counted-manifest-before sha256sum -c "$R/partition.sha256" || return $?
  for phase in python-preview-package python-affected-serial python-affected-worker; do
    run_counted_phase "$phase" yes || return $?
  done
  step counted-early-audit "$QUAL_PYTHON" -P "$R/count_preflight.py" \
    "$R/expected-collection.ids" "$R/reviewed-focus.ids" audit "$R/promoted.json" "$R" --early-only || return $?
  # The staged-wire probe inserts history rows in the package DB. Run it after the
  # counted package probe to retain its clean-start environment.
  run_staged_wire || return $?
  for phase in python-history-export-181 python-upgrade-10k python-size-10k python-restore-155 \
      python-resource-serial python-rest; do
    rc=0
    run_counted_phase "$phase" no || rc=$?
    if [[ "$rc" -ne 0 && "$first" -eq 0 ]]; then first="$rc"; fi
  done
  [[ "$first" -eq 0 ]] || return "$first"
  step counted-full-audit "$QUAL_PYTHON" -P "$R/count_preflight.py" \
    "$R/expected-collection.ids" "$R/reviewed-focus.ids" audit "$R/promoted.json" "$R" --routing-and-order
}
