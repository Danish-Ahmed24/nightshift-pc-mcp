import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const SYSTEM32 = path.join(
  process.env.SystemRoot || "C:\\Windows",
  "System32"
);

export const SHUTDOWN_EXE = path.join(SYSTEM32, "shutdown.exe");
export const RUNDLL32_EXE = path.join(SYSTEM32, "rundll32.exe");
export const POWERSHELL_EXE = path.join(
  SYSTEM32,
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe"
);

export const DEFAULT_DELAY_SECONDS = 20;
export const MAX_DELAY_SECONDS = 315360000;
export const DEFAULT_REASON = "Scheduled by Nightshift PC MCP";

/**
 * Returns true when dry-run mode is enabled via environment variable.
 */
export function isDryRun() {
  return (
    process.env.NIGHTSHIFT_DRY_RUN === "1" ||
    process.env.WINDOWS_SHUTDOWN_DRY_RUN === "1"
  );
}

/**
 * Ensures the server is running on Windows before invoking Windows binaries.
 */
export function assertWindows() {
  if (process.platform !== "win32") {
    throw new Error("Nightshift PC MCP only runs on Windows.");
  }
}

/**
 * Builds validated CLI arguments for Windows shutdown.exe (/s or /r).
 */
export function buildPowerArgs({
  mode = "shutdown",
  delaySeconds = DEFAULT_DELAY_SECONDS,
  force = true,
  reason = DEFAULT_REASON,
} = {}) {
  const modeFlag = mode === "restart" ? "/r" : "/s";
  const args = [modeFlag, "/t", String(delaySeconds)];

  if (force) {
    args.push("/f");
  }

  const cleanedReason = String(reason ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 512);

  if (cleanedReason.length > 0) {
    args.push("/c", cleanedReason);
  }

  return args;
}

/**
 * Executes a Windows binary safely without shell interpolation, or simulates in dry-run mode.
 */
export async function runWindowsExecutable(executable, args) {
  assertWindows();

  if (isDryRun()) {
    return {
      dryRun: true,
      executable,
      args,
    };
  }

  const { stdout, stderr } = await execFileAsync(executable, args, {
    windowsHide: true,
  });

  return {
    dryRun: false,
    executable,
    args,
    stdout,
    stderr,
  };
}

/**
 * Formats child_process execFile errors into a readable MCP tool error message.
 */
export function formatExecError(actionLabel, error) {
  const code = error?.code !== undefined ? ` (exit code ${error.code})` : "";
  const details = [error?.stderr, error?.stdout, error?.message]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" | ");

  return `${actionLabel} failed${code}: ${details || "Unknown error"}`;
}

// Tracks the active keep-awake PowerShell guard process (if any).
let keepAwakeChild = null;
let keepAwakeConfig = {
  active: false,
  keepDisplayOn: false,
  startedAt: null,
};

/**
 * Enables or disables the Windows Keep-Awake guard using SetThreadExecutionState.
 */
export function setKeepAwake({ enabled, keepDisplayOn = false }) {
  assertWindows();

  if (!enabled) {
    const wasActive = keepAwakeConfig.active;
    if (keepAwakeChild && !keepAwakeChild.killed) {
      keepAwakeChild.kill();
    }
    keepAwakeChild = null;
    keepAwakeConfig = {
      active: false,
      keepDisplayOn: false,
      startedAt: null,
    };

    return {
      dryRun: isDryRun(),
      active: false,
      wasActive,
    };
  }

  // Restart guard if settings changed
  if (keepAwakeChild && !keepAwakeChild.killed) {
    keepAwakeChild.kill();
    keepAwakeChild = null;
  }

  const startedAt = new Date().toISOString();
  keepAwakeConfig = {
    active: true,
    keepDisplayOn,
    startedAt,
  };

  if (isDryRun()) {
    return {
      dryRun: true,
      active: true,
      keepDisplayOn,
      startedAt,
    };
  }

  // ES_CONTINUOUS (0x80000000) | ES_SYSTEM_REQUIRED (0x00000001) | optional ES_DISPLAY_REQUIRED (0x00000002)
  const flagsHex = keepDisplayOn ? "0x80000003" : "0x80000001";
  const psScript = [
    "$sig = '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint esFlags);'",
    "$k32 = Add-Type -MemberDefinition $sig -Name 'Win32Power' -Namespace 'Nightshift' -PassThru",
    `while ($true) { $null = $k32::SetThreadExecutionState([uint32]${flagsHex}); Start-Sleep -Seconds 30 }`,
  ].join("; ");

  keepAwakeChild = spawn(
    POWERSHELL_EXE,
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
    {
      windowsHide: true,
      stdio: "ignore",
    }
  );

  keepAwakeChild.on("exit", () => {
    keepAwakeChild = null;
    keepAwakeConfig.active = false;
  });

  return {
    dryRun: false,
    active: true,
    keepDisplayOn,
    startedAt,
    pid: keepAwakeChild.pid,
  };
}

/**
 * Releases any active keep-awake guard (called on server shutdown).
 */
export function cleanupKeepAwake() {
  if (keepAwakeChild && !keepAwakeChild.killed) {
    keepAwakeChild.kill();
  }
  keepAwakeChild = null;
  keepAwakeConfig.active = false;
}
