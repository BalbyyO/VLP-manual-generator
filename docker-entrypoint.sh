#!/bin/sh
set -eu

DATA_PATH="${DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_PATH/sessions" "$DATA_PATH/projects" "$DATA_PATH/users" "$DATA_PATH/shared-sessions" "$DATA_PATH/images"
  chown -R vlp:vlp "$DATA_PATH"
  chmod 0700 "$DATA_PATH"
  exec su-exec vlp:vlp "$@"
fi

mkdir -p "$DATA_PATH/sessions" "$DATA_PATH/projects" "$DATA_PATH/users" "$DATA_PATH/shared-sessions" "$DATA_PATH/images"
exec "$@"
