#!/bin/sh
# No tools, project or user instructions, MCP servers or saved session, so a
# review depends only on the prompt. The unset variables come from a parent session.
exec env -u CLAUDECODE -u CLAUDE_EFFORT -u CLAUDE_CODE_CHILD_SESSION -u CLAUDE_CODE_SESSION_ID \
  claude -p --model claude-sonnet-5-6 --effort high \
  --tools "" --safe-mode --strict-mcp-config --no-session-persistence \
  --system-prompt "You are a careful code reviewer. Follow the instructions in the message."
