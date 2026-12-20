#!/bin/sh
set -eu
umask 077
: "${ARNSTACK_REGISTRY:?Set the protected registry URL}"
: "${ARNSTACK_REGISTRY_TOKEN:?Inject a team credential}"
unset ARNSTACK_CATALOG
arnstack org sync "${1:?Supply the path to the trusted team inventory}"
if [ "$#" -gt 1 ]; then
  arnstack org check "${2:?Consumer ID required}" "${3:?Provider ID required}"
fi
