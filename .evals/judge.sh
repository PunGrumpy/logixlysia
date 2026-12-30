#!/bin/sh
# Isolated in the same way as reviewer.sh.
exec env -u CLAUDECODE -u CLAUDE_EFFORT -u CLAUDE_CODE_CHILD_SESSION -u CLAUDE_CODE_SESSION_ID \
  claude -p --model claude-opus-5-6 --effort medium \
  --tools "" --safe-mode --strict-mcp-config --no-session-persistence \
  --system-prompt "You are an impartial judge. Follow the instructions in the message."
