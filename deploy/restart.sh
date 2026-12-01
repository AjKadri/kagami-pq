#!/bin/sh
# Restart KagamiPQ and wait until it reports healthy. Run on the server as root.
set -eu
systemctl restart kagami-pq
i=0
until curl -fsS -o /dev/null http://127.0.0.1:8790/health.json; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "not healthy after 60 s" >&2
    journalctl -u kagami-pq -n 30 --no-pager >&2
    exit 1
  fi
  sleep 1
done
echo "kagami-pq is healthy"
