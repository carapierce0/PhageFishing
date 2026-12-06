#!/usr/bin/env bash
# Start the pipeline server on :8000.
#
# No --reload by default: a reload restarts the process and orphans any run in
# flight, since the thread reading the pipeline's stdout goes with it. Use
# RELOAD=1 while working on the server itself.
#
# The pipeline runs under whichever interpreter has kaptive beside it
# (config.python_executable). Override either side if needed:
#   PHAGEFISHING_PYTHON=/path/to/env/bin/python ./run.sh
set -euo pipefail
cd "$(dirname "$0")"
exec "${SERVER_PYTHON:-python3}" -m uvicorn phagefishing_server.app:app \
  --host 127.0.0.1 --port "${PORT:-8000}" ${RELOAD:+--reload}
