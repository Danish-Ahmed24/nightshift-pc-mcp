# Nightshift PC MCP (`nightshift-pc-mcp`)

[![M8ven Score](https://m8ven.ai/badge/mcp/danish-ahmed24-nightshift-pc-mcp-m2auk9?v=fede32ed54f0d58dff7b7fe5d71296db)](https://m8ven.ai/mcp/danish-ahmed24-nightshift-pc-mcp-m2auk9?s=readme)

A lightweight **Model Context Protocol (MCP)** server for Windows designed for **unattended, overnight AI agent workflows**.

When you delegate a long-running coding, build, or research task to an autonomous agent (such as **Google Antigravity**, Claude Desktop, or Cursor) before going to sleep, `nightshift-pc-mcp` gives the agent a safe, structured toolset to power down your PC automatically once its work is verified and complete—with a configurable grace-period delay and instant abort support.

---

## Why Nightshift PC MCP?

Running autonomous agents overnight usually leaves you with two bad options: leave your workstation running at full power until morning, or set a blind OS shutdown timer that might kill the machine mid-task. By exposing power controls over MCP, the **agent itself** triggers shutdown only after its final step succeeds.

---

## Available Tools

| Tool | Description | Parameters |
|---|---|---|
| `shutdown_pc` | Schedules a Windows shutdown via `shutdown.exe /s /t <delaySeconds>` | `delaySeconds` (int, default `20`), `force` (bool, default `true`), `reason` (string, max 512 chars) |
| `cancel_shutdown` | Aborts a pending Windows shutdown via `shutdown.exe /a` | *(none)* |

---

## Quick Start

### 1. Install Dependencies

```bash
git clone https://github.com/Danish-Ahmed24/nightshift-pc-mcp.git
cd nightshift-pc-mcp
npm install
```

### 2. Register in Your MCP Client (e.g., Antigravity `mcp_config.json`)

```json
{
  "mcpServers": {
    "windows-shutdown": {
      "command": "node",
      "args": [
        "C:\\Users\\<your-user>\\Projects\\nightshift-pc-mcp\\src\\index.js"
      ]
    }
  }
}
```

### 3. Safe Dry-Run Testing

Verify tool schemas and argument handling **without** shutting down your machine:

```bash
npm test
```

The test harness sets `WINDOWS_SHUTDOWN_DRY_RUN=1` so `shutdown.exe /s` is simulated safely and never executed during automated tests.

---

## Roadmap — Unattended Overnight Agent Controls

Planned capabilities (tracked in [GitHub Issues](https://github.com/Danish-Ahmed24/nightshift-pc-mcp/issues)):
- **Sleep / Hibernate & Lock Screen** (`sleep_pc`, `hibernate_pc`, `lock_workstation`) for non-destructive low-power states.
- **Keep-Awake Guard (`prevent_sleep`)** so Windows doesn't fall asleep *mid-task* while an overnight agent run is still active.
- **Pre-Shutdown Safety Checks** (check active CPU/disk processes, unsaved git working trees, or running builds before allowing shutdown).
- **Completion Summary Log / Webhook** (write an overnight morning report or send a push/Discord/Telegram ping right before powering off).

---

## License

MIT
