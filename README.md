# Nightshift PC MCP (`nightshift-pc-mcp`)

[![M8ven Score](https://m8ven.ai/badge/mcp/danish-ahmed24-nightshift-pc-mcp-m2auk9?v=fede32ed54f0d58dff7b7fe5d71296db)](https://m8ven.ai/mcp/danish-ahmed24-nightshift-pc-mcp-m2auk9?s=readme)
![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)
![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18.0.0-339933?logo=node.js&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)

A lightweight **Model Context Protocol (MCP)** server for Windows built for **vibe-coding hackathons** and **unattended, overnight AI agent workflows**.

Let your AI agent (Google Antigravity, Cursor, or Claude Desktop) keep your laptop awake during long builds, verify your git repo and dev servers are clean, write a morning-after shift report (with optional Discord/Slack ping), and safely sleep, lock, restart, or shut down your PC when the sprint is done.

![Nightshift PC MCP Demo](./assets/demo.gif)

---

## Why Nightshift PC MCP?

During hackathons and overnight vibe-coding runs, you usually hit one of three annoying problems:
1. **Windows falls asleep mid-build** while you grab coffee or take a nap, killing your agent loop.
2. **You leave your workstation burning power all night** after a 20-minute agent run finishes.
3. **A blind shutdown wipes unsaved hackathon work** or kills a running dev server before changes are committed.

`nightshift-pc-mcp` gives the **agent itself** a safe, structured power and pre-flight guardrail toolset.

---

## Available Tools (10)

| Tool | Description | Key Parameters |
|---|---|---|
| `ring_alarm` | Plays a looping completion alarm sound with an always-on-top Windows popup (dismiss with **Space**, **Enter**, **Esc**, or the Stop button) | `title` (string), `message` (string), `tone` (`chime` \| `urgent` \| `gentle`), `maxDurationSeconds` (int, default `300`, `0` = unlimited) |
| `stop_alarm` | Stops any currently ringing completion alarm started by `ring_alarm` | *(none)* |
| `keep_awake` | Prevents Windows from auto-sleeping via Win32 `SetThreadExecutionState` | `enabled` (bool), `keepDisplayOn` (bool, default `false`) |
| `pre_flight_check` | Read-only safety check for uncommitted git changes, unpushed commits, and active dev/build processes | `repoPath` (string), `watchProcesses` (string[]) |
| `write_shift_report` | Writes a Markdown morning-after report and optionally pings a Discord/Slack webhook | `summary` (string), `title`, `completedTasks`, `warnings`, `powerAction`, `outputPath`, `webhookUrl` |
| `sleep_pc` | Puts Windows into Sleep (or Hibernate) while preserving open IDE tabs & servers | `hibernate` (bool, default `false`) |
| `lock_workstation` | Locks the Windows screen (`Win+L` equivalent) while background tasks keep running | *(none)* |
| `shutdown_pc` | Schedules a Windows shutdown via `shutdown.exe /s /t <delaySeconds>` | `delaySeconds` (int, default `20`), `force` (bool, default `true`), `reason` (string) |
| `restart_pc` | Schedules a Windows restart via `shutdown.exe /r /t <delaySeconds>` | `delaySeconds` (int, default `20`), `force` (bool, default `true`), `reason` (string) |
| `cancel_shutdown` | Aborts any pending Windows shutdown or restart via `shutdown.exe /a` | *(none)* |

---

## Vibe-Coding Hackathon Playbook

Drop this into your agent prompt before stepping away or going to sleep:

> *"Keep the PC awake with `keep_awake(enabled=true)` while you finish building and testing the app. Once `npm test` passes, run `pre_flight_check` on this repo, write a summary to `nightshift-report.md` with `write_shift_report`, turn off `keep_awake`, and put the PC to sleep with `sleep_pc`."*

The agent will:
1. Lock out Windows auto-sleep during the heavy build/test loop.
2. Verify no uncommitted files or orphan `node.exe` / `vite.exe` / `python.exe` processes are left behind.
3. Leave you a crisp `nightshift-report.md` (and optional Discord notification) for demo time.
4. Put your PC to sleep cleanly without closing your hackathon browser tabs or IDE.

---

## Quick Start

### 1. Install Dependencies

```bash
git clone https://github.com/Danish-Ahmed24/nightshift-pc-mcp.git
cd nightshift-pc-mcp
npm install
```

### 2. Register in Your MCP Client

Add this to your Antigravity `mcp_config.json`, Cursor MCP settings, or Claude Desktop config:

```json
{
  "mcpServers": {
    "nightshift-pc": {
      "command": "node",
      "args": [
        "C:\\Users\\<your-user>\\Projects\\nightshift-pc-mcp\\src\\index.js"
      ]
    }
  }
}
```

### 3. Safe Dry-Run Testing

Verify all 10 tool schemas, argument validation, pre-flight checks, completion alarm, and shift reports **without** sleeping or shutting down your machine:

```bash
npm test
```

You can also run the server in dry-run mode anytime by setting `NIGHTSHIFT_DRY_RUN=1` (or `WINDOWS_SHUTDOWN_DRY_RUN=1`).

---

## Security & Guardrails

- **No shell interpolation:** All Windows executables (`shutdown.exe`, `rundll32.exe`, `tasklist.exe`, `git`) are invoked via `execFile` / `spawn` with explicit argument arrays.
- **20-second grace period:** `shutdown_pc` and `restart_pc` default to a 20-second delay so you can always abort with `cancel_shutdown` or `shutdown /a`.
- **Automatic cleanup:** Any active `keep_awake` guard or `ring_alarm` window is automatically released when the MCP server exits (`SIGINT` / `SIGTERM`).

---

## License

[MIT](./LICENSE)
