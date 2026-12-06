import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isDryRun } from "./power.js";

const execFileAsync = promisify(execFile);

export const DEFAULT_WATCH_PROCESSES = [
  "node.exe",
  "python.exe",
  "cargo.exe",
  "rustc.exe",
  "docker.exe",
  "ffmpeg.exe",
  "msbuild.exe",
  "vite.exe",
];

/**
 * Parses CSV output from `tasklist /FO CSV /NH` into unique lowercase process names.
 */
function parseTasklistCsv(csvText) {
  const names = new Set();
  for (const rawLine of csvText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('"')) continue;
    const endQuote = line.indexOf('"', 1);
    if (endQuote > 1) {
      names.add(line.slice(1, endQuote).toLowerCase());
    }
  }
  return names;
}

/**
 * Checks running Windows processes against a list of active dev/build process names.
 */
async function checkRunningProcesses(watchProcesses) {
  if (process.platform !== "win32") {
    return { checked: false, matches: [], note: "Non-Windows platform" };
  }

  const { stdout } = await execFileAsync("tasklist.exe", ["/FO", "CSV", "/NH"], {
    windowsHide: true,
  });
  const active = parseTasklistCsv(stdout);

  const normalizedWatch = watchProcesses.map((name) =>
    name.toLowerCase().endsWith(".exe") ? name.toLowerCase() : `${name.toLowerCase()}.exe`
  );

  const matches = normalizedWatch.filter((proc) => active.has(proc));
  return { checked: true, matches };
}

/**
 * Checks git working tree status and unpushed commits for a repository path.
 */
async function checkGitRepo(repoPath) {
  const resolved = path.resolve(repoPath);

  try {
    const { stdout: statusOut } = await execFileAsync(
      "git",
      ["-C", resolved, "status", "--porcelain"],
      { windowsHide: true }
    );

    const changedFiles = statusOut
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);

    let branch = "unknown";
    try {
      const { stdout: branchOut } = await execFileAsync(
        "git",
        ["-C", resolved, "rev-parse", "--abbrev-ref", "HEAD"],
        { windowsHide: true }
      );
      branch = branchOut.trim() || "unknown";
    } catch {
      // Ignore detached/empty repo branch errors
    }

    let unpushedCommits = 0;
    try {
      const { stdout: aheadOut } = await execFileAsync(
        "git",
        ["-C", resolved, "rev-list", "--count", "@{u}..HEAD"],
        { windowsHide: true }
      );
      unpushedCommits = Number.parseInt(aheadOut.trim(), 10) || 0;
    } catch {
      // Upstream may not be configured; treat as 0
    }

    return {
      isGitRepo: true,
      repoPath: resolved,
      branch,
      dirtyCount: changedFiles.length,
      changedFilesPreview: changedFiles.slice(0, 15),
      unpushedCommits,
    };
  } catch (err) {
    return {
      isGitRepo: false,
      repoPath: resolved,
      error: err?.message || "Not a git repository or git unavailable",
    };
  }
}

/**
 * Runs pre-shutdown safety checks (git dirty/unpushed state + active dev/build processes).
 */
export async function runPreFlightCheck({
  repoPath,
  watchProcesses = DEFAULT_WATCH_PROCESSES,
} = {}) {
  const warnings = [];
  let git = null;

  if (repoPath) {
    git = await checkGitRepo(repoPath);
    if (git.isGitRepo) {
      if (git.dirtyCount > 0) {
        warnings.push(
          `Git repo has ${git.dirtyCount} uncommitted change(s) on branch '${git.branch}'.`
        );
      }
      if (git.unpushedCommits > 0) {
        warnings.push(
          `Git repo has ${git.unpushedCommits} unpushed commit(s) on branch '${git.branch}'.`
        );
      }
    } else {
      warnings.push(`Could not inspect git repo at ${git.repoPath}: ${git.error}`);
    }
  }

  let processes = { checked: false, matches: [] };
  try {
    processes = await checkRunningProcesses(watchProcesses);
    if (processes.matches.length > 0) {
      warnings.push(
        `Watched dev/build processes still running: ${processes.matches.join(", ")}.`
      );
    }
  } catch (err) {
    warnings.push(`Process check failed: ${err?.message || "Unknown error"}`);
  }

  return {
    safeToShutdown: warnings.length === 0,
    warnings,
    git,
    processes,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Writes a Markdown overnight/hackathon shift report and optionally sends a webhook summary.
 */
export async function writeShiftReport({
  title = "Nightshift Run Report",
  summary,
  completedTasks = [],
  warnings = [],
  powerAction = "none",
  outputPath = "nightshift-report.md",
  webhookUrl,
}) {
  const timestamp = new Date().toISOString();
  const resolvedPath = path.resolve(outputPath);

  const lines = [
    `# ${title}`,
    "",
    `- **Timestamp:** ${timestamp}`,
    `- **Power Action:** ${powerAction}`,
    "",
    "## Summary",
    "",
    summary,
    "",
  ];

  if (completedTasks.length > 0) {
    lines.push("## Completed Tasks", "");
    for (const task of completedTasks) {
      lines.push(`- [x] ${task}`);
    }
    lines.push("");
  }

  if (warnings.length > 0) {
    lines.push("## Warnings / Follow-ups", "");
    for (const warning of warnings) {
      lines.push(`- ⚠️ ${warning}`);
    }
    lines.push("");
  }

  const markdown = lines.join("\n");
  await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
  await fs.writeFile(resolvedPath, markdown, "utf8");

  let webhookResult = null;
  if (webhookUrl) {
    let parsed;
    try {
      parsed = new URL(webhookUrl);
    } catch {
      throw new Error("Invalid webhookUrl: must be a valid http(s) URL.");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Invalid webhookUrl: only http and https protocols are supported.");
    }

    if (isDryRun()) {
      webhookResult = {
        dryRun: true,
        sent: false,
        url: parsed.origin + parsed.pathname,
      };
    } else {
      const payload = {
        content: `**${title}** (${powerAction})\n${summary}`,
        text: `*${title}* (${powerAction})\n${summary}`,
      };
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`Webhook returned HTTP ${response.status}`);
      }
      webhookResult = {
        dryRun: false,
        sent: true,
        status: response.status,
      };
    }
  }

  return {
    outputPath: resolvedPath,
    timestamp,
    webhookResult,
  };
}
