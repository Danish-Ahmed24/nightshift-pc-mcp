import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  DEFAULT_DELAY_SECONDS,
  DEFAULT_REASON,
  MAX_DELAY_SECONDS,
  RUNDLL32_EXE,
  SHUTDOWN_EXE,
  buildPowerArgs,
  cleanupKeepAwake,
  formatExecError,
  runWindowsExecutable,
  setKeepAwake,
} from "./power.js";
import {
  DEFAULT_WATCH_PROCESSES,
  runPreFlightCheck,
  writeShiftReport,
} from "./safety.js";
import {
  DEFAULT_ALARM_MESSAGE,
  DEFAULT_ALARM_TITLE,
  DEFAULT_ALARM_TONE,
  DEFAULT_MAX_DURATION_SECONDS,
  MAX_ALARM_DURATION_SECONDS,
  cleanupAlarm,
  startFinishAlarm,
  stopFinishAlarm,
} from "./alarm.js";

const server = new McpServer({
  name: "nightshift-pc-mcp",
  version: "1.2.0",
});

/**
 * Shared handler for scheduled shutdown_pc and restart_pc tools.
 */
async function handleScheduledPower({ mode, delaySeconds, force, reason }) {
  const args = buildPowerArgs({ mode, delaySeconds, force, reason });
  const label = mode === "restart" ? "Windows restart" : "Windows shutdown";

  try {
    const result = await runWindowsExecutable(SHUTDOWN_EXE, args);

    if (result.dryRun) {
      return {
        content: [
          {
            type: "text",
            text: `[DRY RUN] Would execute ${result.executable} with args ${JSON.stringify(result.args)}`,
          },
        ],
      };
    }

    return {
      content: [
        {
          type: "text",
          text: `${label} scheduled in ${delaySeconds} seconds (force=${force}). Run cancel_shutdown or 'shutdown /a' before the timer expires to abort.`,
        },
      ],
    };
  } catch (error) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: formatExecError(`Scheduling ${label}`, error),
        },
      ],
    };
  }
}

const scheduledPowerInputSchema = {
  delaySeconds: z
    .number()
    .int()
    .min(0)
    .max(MAX_DELAY_SECONDS)
    .default(DEFAULT_DELAY_SECONDS)
    .describe("Seconds to wait before executing (default: 20)."),
  force: z
    .boolean()
    .default(true)
    .describe("Force running applications to close without warning (/f). Default: true."),
  reason: z
    .string()
    .max(512)
    .default(DEFAULT_REASON)
    .describe("Optional reason shown in the Windows notification (/c)."),
};

server.registerTool(
  "shutdown_pc",
  {
    title: "Shut Down Windows PC",
    description:
      "Schedules a Windows PC shutdown after a delay (defaults to 20 seconds). Use cancel_shutdown or 'shutdown /a' to abort before the timer expires.",
    inputSchema: scheduledPowerInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async ({
    delaySeconds = DEFAULT_DELAY_SECONDS,
    force = true,
    reason = DEFAULT_REASON,
  }) => handleScheduledPower({ mode: "shutdown", delaySeconds, force, reason })
);

server.registerTool(
  "restart_pc",
  {
    title: "Restart Windows PC",
    description:
      "Schedules a Windows PC restart after a delay (defaults to 20 seconds). Use cancel_shutdown or 'shutdown /a' to abort before the timer expires.",
    inputSchema: scheduledPowerInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async ({
    delaySeconds = DEFAULT_DELAY_SECONDS,
    force = true,
    reason = DEFAULT_REASON,
  }) => handleScheduledPower({ mode: "restart", delaySeconds, force, reason })
);

server.registerTool(
  "cancel_shutdown",
  {
    title: "Cancel Pending Windows Shutdown or Restart",
    description: "Aborts a pending Windows PC shutdown or restart using 'shutdown.exe /a'.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      const result = await runWindowsExecutable(SHUTDOWN_EXE, ["/a"]);

      if (result.dryRun) {
        return {
          content: [
            {
              type: "text",
              text: `[DRY RUN] Would execute ${result.executable} with args ${JSON.stringify(result.args)}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: "Pending Windows shutdown/restart has been cancelled.",
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: formatExecError("Cancelling Windows shutdown", error),
          },
        ],
      };
    }
  }
);

server.registerTool(
  "sleep_pc",
  {
    title: "Sleep or Hibernate Windows PC",
    description:
      "Puts the Windows PC into Sleep (default) or Hibernate mode, preserving open hackathon tabs, IDEs, and dev servers.",
    inputSchema: {
      hibernate: z
        .boolean()
        .default(false)
        .describe("Use Hibernate (shutdown.exe /h) instead of Sleep. Default: false."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async ({ hibernate = false }) => {
    const executable = hibernate ? SHUTDOWN_EXE : RUNDLL32_EXE;
    const args = hibernate
      ? ["/h"]
      : ["powrprof.dll,SetSuspendState", "0,1,0"];
    const actionLabel = hibernate ? "Hibernating Windows PC" : "Sleeping Windows PC";

    try {
      const result = await runWindowsExecutable(executable, args);
      if (result.dryRun) {
        return {
          content: [
            {
              type: "text",
              text: `[DRY RUN] Would execute ${result.executable} with args ${JSON.stringify(result.args)}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: hibernate
              ? "Windows PC is entering Hibernate mode."
              : "Windows PC is entering Sleep mode.",
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: "text", text: formatExecError(actionLabel, error) }],
      };
    }
  }
);

server.registerTool(
  "lock_workstation",
  {
    title: "Lock Windows Workstation",
    description:
      "Immediately locks the Windows screen (Win+L equivalent) while keeping background agents and servers running.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      const result = await runWindowsExecutable(RUNDLL32_EXE, [
        "user32.dll,LockWorkStation",
      ]);

      if (result.dryRun) {
        return {
          content: [
            {
              type: "text",
              text: `[DRY RUN] Would execute ${result.executable} with args ${JSON.stringify(result.args)}`,
            },
          ],
        };
      }

      return {
        content: [{ type: "text", text: "Windows workstation locked." }],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          { type: "text", text: formatExecError("Locking workstation", error) },
        ],
      };
    }
  }
);

server.registerTool(
  "keep_awake",
  {
    title: "Keep-Awake Guard",
    description:
      "Prevents Windows from auto-sleeping during long overnight builds or hackathon vibe-coding sprints, or releases the guard when done.",
    inputSchema: {
      enabled: z
        .boolean()
        .describe("true to keep Windows awake; false to restore normal sleep behavior."),
      keepDisplayOn: z
        .boolean()
        .default(false)
        .describe("Also keep the monitor awake while enabled. Default: false."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async ({ enabled, keepDisplayOn = false }) => {
    try {
      const result = setKeepAwake({ enabled, keepDisplayOn });
      const prefix = result.dryRun ? "[DRY RUN] " : "";

      if (result.active) {
        return {
          content: [
            {
              type: "text",
              text: `${prefix}Keep-Awake guard enabled (keepDisplayOn=${keepDisplayOn}, startedAt=${result.startedAt}).`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `${prefix}Keep-Awake guard disabled (normal Windows sleep restored).`,
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          { type: "text", text: formatExecError("Updating Keep-Awake guard", error) },
        ],
      };
    }
  }
);

server.registerTool(
  "pre_flight_check",
  {
    title: "Pre-Shutdown Safety Check",
    description:
      "Checks for uncommitted git changes, unpushed commits, and active dev/build processes before shutting down or sleeping the PC.",
    inputSchema: {
      repoPath: z
        .string()
        .optional()
        .describe("Optional path to a git repository to check for dirty files or unpushed commits."),
      watchProcesses: z
        .array(z.string())
        .optional()
        .describe(
          `Process names to flag if still running. Defaults to: ${DEFAULT_WATCH_PROCESSES.join(", ")}.`
        ),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async ({ repoPath, watchProcesses }) => {
    const report = await runPreFlightCheck({ repoPath, watchProcesses });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(report, null, 2),
        },
      ],
    };
  }
);

server.registerTool(
  "write_shift_report",
  {
    title: "Write Overnight / Hackathon Shift Report",
    description:
      "Writes a Markdown morning-after report (completed tasks, warnings, power action) and optionally posts a summary to a Discord/Slack webhook.",
    inputSchema: {
      title: z
        .string()
        .default("Nightshift Run Report")
        .describe("Report heading (e.g. 'Hackathon Sprint #2 Report')."),
      summary: z
        .string()
        .min(1)
        .describe("High-level summary of what the agent accomplished."),
      completedTasks: z
        .array(z.string())
        .default([])
        .describe("Checklist of completed items."),
      warnings: z
        .array(z.string())
        .default([])
        .describe("Any warnings or follow-up items for the human."),
      powerAction: z
        .enum(["none", "shutdown", "restart", "sleep", "hibernate", "lock"])
        .default("none")
        .describe("Power action taken after writing the report."),
      outputPath: z
        .string()
        .default("nightshift-report.md")
        .describe("Path where the Markdown report should be written."),
      webhookUrl: z
        .string()
        .optional()
        .describe("Optional Discord/Slack/HTTP webhook URL to notify."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  async (params) => {
    try {
      const result = await writeShiftReport(params);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          { type: "text", text: formatExecError("Writing shift report", error) },
        ],
      };
    }
  }
);

server.registerTool(
  "ring_alarm",
  {
    title: "Ring Completion Alarm",
    description:
      "Plays a looping completion alarm sound with an always-on-top Windows popup so you can hear it away from your PC. Press Spacebar, Enter, Escape, click Stop, or call stop_alarm to silence it.",
    inputSchema: {
      title: z
        .string()
        .max(120)
        .default(DEFAULT_ALARM_TITLE)
        .describe("Heading shown in the alarm popup window."),
      message: z
        .string()
        .max(300)
        .default(DEFAULT_ALARM_MESSAGE)
        .describe("Message shown in the alarm popup window."),
      tone: z
        .enum(["chime", "urgent", "gentle"])
        .default(DEFAULT_ALARM_TONE)
        .describe("Alarm sound style: 'chime' (default), 'urgent', or 'gentle'."),
      maxDurationSeconds: z
        .number()
        .int()
        .min(0)
        .max(MAX_ALARM_DURATION_SECONDS)
        .default(DEFAULT_MAX_DURATION_SECONDS)
        .describe(
          "Auto-stop safety timeout in seconds (default: 300). Set to 0 to ring indefinitely until stopped."
        ),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async ({
    title = DEFAULT_ALARM_TITLE,
    message = DEFAULT_ALARM_MESSAGE,
    tone = DEFAULT_ALARM_TONE,
    maxDurationSeconds = DEFAULT_MAX_DURATION_SECONDS,
  }) => {
    try {
      const result = startFinishAlarm({
        title,
        message,
        tone,
        maxDurationSeconds,
      });
      const prefix = result.dryRun ? "[DRY RUN] " : "";
      const timeoutNote =
        maxDurationSeconds > 0
          ? `auto-stop after ${maxDurationSeconds}s`
          : "rings until stopped";

      return {
        content: [
          {
            type: "text",
            text: `${prefix}Completion alarm started (tone=${result.tone}, ${timeoutNote}, title="${result.title}"). Press Space, Enter, or Esc on the popup window—or call stop_alarm—to silence it.`,
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          { type: "text", text: formatExecError("Starting completion alarm", error) },
        ],
      };
    }
  }
);

server.registerTool(
  "stop_alarm",
  {
    title: "Stop Completion Alarm",
    description: "Stops any currently ringing completion alarm started by ring_alarm.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      const result = stopFinishAlarm();
      const prefix = result.dryRun ? "[DRY RUN] " : "";

      return {
        content: [
          {
            type: "text",
            text: result.wasRinging
              ? `${prefix}Completion alarm stopped.`
              : `${prefix}No completion alarm was ringing.`,
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          { type: "text", text: formatExecError("Stopping completion alarm", error) },
        ],
      };
    }
  }
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cleanupKeepAwake();
    cleanupAlarm();
    process.exit(0);
  });
}
process.on("exit", () => {
  cleanupKeepAwake();
  cleanupAlarm();
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  cleanupKeepAwake();
  cleanupAlarm();
  console.error("Failed to start nightshift-pc-mcp server:", err);
  process.exit(1);
});
