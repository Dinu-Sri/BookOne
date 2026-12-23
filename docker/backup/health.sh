#!/bin/sh
# Healthy when the last good backup is younger than 26 hours.
last=$(cat /backup/last-success 2>/dev/null || echo 0)
[ $(( $(date +%s) - last )) -lt 93600 ]
