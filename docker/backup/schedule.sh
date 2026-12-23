#!/bin/sh
# Runs backup.sh every night at 01:30 Colombo time (UTC+05:30, no summer time), and at start when the last one is old.
set -u
dir=/usr/local/lib/bookone
trap 'exit 0' TERM INT

if ! "$dir/health.sh"; then "$dir/backup.sh" || true; fi
while :; do
  now=$(date +%s)
  # 01:30 in Colombo is 20:00 UTC.
  wait_s=$(( (72000 - now % 86400 + 86400) % 86400 ))
  [ "$wait_s" -gt 0 ] || wait_s=86400
  echo "Next backup in $(( wait_s / 3600 )) h $(( wait_s % 3600 / 60 )) min."
  sleep "$wait_s" & wait $!
  # One more try after ten minutes, for a short network fault.
  "$dir/backup.sh" || { sleep 600 & wait $!; "$dir/backup.sh" || true; }
done
