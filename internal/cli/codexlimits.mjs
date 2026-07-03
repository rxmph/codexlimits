#!/usr/bin/env node
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir, platform } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(__dirname, "../..");
const packageInfo = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
);

const productName = "Codex Limits";
const cliName = "codexlimits";
const skillName = "codex-usage";
const defaultCodexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
const args = process.argv.slice(2);
const command =
  args[0] === "--help" || args[0] === "-h"
    ? "help"
    : args[0] && !args[0].startsWith("-")
      ? args[0]
      : "install";

const optionsWithValues = new Set(["--codex-home"]);

main();

function main() {
  switch (command) {
    case "install":
    case "update":
      if (wantsHelp()) return usage();
      install();
      break;
    case "doctor":
      if (wantsHelp()) return usage();
      doctor();
      break;
    case "reset":
      if (wantsHelp()) return usage();
      reset();
      break;
    case "run":
      runReporter();
      break;
    case "help":
      usage();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      usage();
      process.exitCode = 2;
  }
}

function usage() {
  console.log(`${productName}

Usage:
  ${cliName} [install] [--codex-home <path>] [--json]
  ${cliName} update [--codex-home <path>] [--json]
  ${cliName} doctor [--codex-home <path>] [--json]
  ${cliName} reset [--codex-home <path>] [--json]
  ${cliName} run [report args...]

Examples:
  npx ${cliName}
  npx ${cliName} doctor
  npx ${cliName} run resets --no-colour

Install writes a Codex skill to:
  ${skillDir()}

After installing, restart Codex and ask:
  Use $${skillName} to check my Codex usage.
`);
}

function install() {
  const skillRoot = skillDir();
  const scriptsDir = join(skillRoot, "scripts");
  const binDir = join(skillRoot, "bin");

  mkdirSync(scriptsDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  copyFileSync(
    join(packageRoot, "internal", "reporter", "codex_usage.py"),
    join(binDir, "codex_usage.py"),
  );
  writeFileSync(join(skillRoot, "SKILL.md"), skillMarkdown(), "utf8");
  writeFileSync(join(scriptsDir, "run-codex-usage.ps1"), ps1Wrapper(), "utf8");
  writeFileSync(join(scriptsDir, "run-codex-usage.sh"), shWrapper(), {
    encoding: "utf8",
    mode: 0o755,
  });

  const result = {
    ok: true,
    package: `${packageInfo.name}@${packageInfo.version}`,
    skill: skillName,
    codexHome: codexHome(),
    installedTo: skillRoot,
  };

  if (hasFlag("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`${productName} installed ${skillName}.`);
    console.log(`Skill path: ${skillRoot}`);
    console.log("");
    console.log("Restart Codex, then ask:");
    console.log(`  Use $${skillName} to check my Codex usage.`);
  }
}

function doctor() {
  const skillRoot = skillDir();
  const checks = [
    ["Codex home", codexHome(), existsSync(codexHome())],
    ["Skill directory", skillRoot, existsSync(skillRoot)],
    ["Skill file", join(skillRoot, "SKILL.md"), existsSync(join(skillRoot, "SKILL.md"))],
    [
      "Python reporter",
      join(skillRoot, "bin", "codex_usage.py"),
      existsSync(join(skillRoot, "bin", "codex_usage.py")),
    ],
    [
      "PowerShell wrapper",
      join(skillRoot, "scripts", "run-codex-usage.ps1"),
      existsSync(join(skillRoot, "scripts", "run-codex-usage.ps1")),
    ],
    [
      "Shell wrapper",
      join(skillRoot, "scripts", "run-codex-usage.sh"),
      existsSync(join(skillRoot, "scripts", "run-codex-usage.sh")),
    ],
  ];
  const python = findPython();
  checks.push(["Python", python || "not found", Boolean(python)]);

  const ok = checks.every(([, , passed]) => passed);
  if (hasFlag("--json")) {
    console.log(
      JSON.stringify(
        {
          ok,
          checks: checks.map(([name, path, passed]) => ({
            name,
            path: typeof path === "string" ? path : [path.command, ...path.prefixArgs].join(" "),
            ok: passed,
          })),
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`${productName} doctor`);
    for (const [name, path, passed] of checks) {
      console.log(`${passed ? "OK " : "ERR"} ${name}: ${path}`);
    }
    if (!ok) process.exitCode = 1;
  }
}

function reset() {
  const target = skillDir();
  rmSync(target, { recursive: true, force: true });
  if (hasFlag("--json")) {
    console.log(JSON.stringify({ ok: true, removed: target }, null, 2));
  } else {
    console.log(`Removed ${target}`);
  }
}

function runReporter() {
  const python = findPython();
  if (!python) {
    console.error("Python 3 was not found. Install Python 3.10 or newer, then try again.");
    process.exit(1);
  }
  const script = existsSync(join(skillDir(), "bin", "codex_usage.py"))
    ? join(skillDir(), "bin", "codex_usage.py")
    : join(packageRoot, "internal", "reporter", "codex_usage.py");
  const childArgs = [script, ...args.slice(1)];
  const result = spawnSync(python.command, [...python.prefixArgs, ...childArgs], {
    stdio: "inherit",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  process.exit(result.status ?? 1);
}

function findPython() {
  const candidates =
    platform() === "win32"
      ? [
          { command: "python", prefixArgs: [] },
          { command: "py", prefixArgs: ["-3"] },
        ]
      : [
          { command: "python3", prefixArgs: [] },
          { command: "python", prefixArgs: [] },
        ];
  for (const candidate of candidates) {
    const result = spawnSync(candidate.command, [...candidate.prefixArgs, "--version"], {
      encoding: "utf8",
    });
    if (result.status === 0) return candidate;
  }
  return null;
}

function skillMarkdown() {
  const ps1Path = join(skillDir(), "scripts", "run-codex-usage.ps1");
  const shPath = join(skillDir(), "scripts", "run-codex-usage.sh");
  return `---
name: ${skillName}
description: Check the user's local Codex usage report, Codex rate-limit windows, reset credit availability, and reset credit expiration times. Use when the user asks about Codex usage, available usage, reset credits, rate limits, quota, limits, "when do my resets expire", "when does Codex reset", or similar account usage status.
---

# Codex Usage

## Quick Start

Run the bundled wrapper for the current platform.

Windows PowerShell:

\`\`\`powershell
& "${escapeForMarkdown(ps1Path)}"
\`\`\`

macOS/Linux:

\`\`\`sh
"${escapeForMarkdown(shPath)}"
\`\`\`

The wrappers run the bundled \`bin/codex_usage.py\` with UTF-8 output enabled. UTF-8 is required because the report prints table characters that can fail under some default terminal encodings.

## Response Workflow

Summarize the report instead of pasting the full output unless the user asks for raw details.

Prioritize:

- Available reset credits.
- Each reset credit's local expiration date and time.
- Primary and weekly rate-limit windows: used percent, reset duration, and local reset time.
- Any endpoint errors or missing sections that affect confidence.

Use exact local dates and times from the report. If the report says an endpoint is undocumented or returns an error such as 403, state that briefly.

## Failure Handling

If the wrapper fails because the bundled source script is missing, tell the user to reinstall:

\`\`\`sh
npx ${cliName} update
\`\`\`

If Python cannot be found, tell the user to install Python 3.10 or newer.
`;
}

function ps1Wrapper() {
  const script = join(skillDir(), "bin", "codex_usage.py");
  return `$ErrorActionPreference = "Stop"
$env:PYTHONIOENCODING = "utf-8"

$scriptPath = "${escapePowerShell(script)}"
if (-not (Test-Path -LiteralPath $scriptPath)) {
    throw "Codex usage script not found at $scriptPath. Reinstall with: npx ${cliName} update"
}

python $scriptPath @args
`;
}

function shWrapper() {
  const script = join(skillDir(), "bin", "codex_usage.py");
  return `#!/usr/bin/env sh
set -eu
export PYTHONIOENCODING=utf-8

SCRIPT_PATH='${escapeSingleQuotedShell(script)}'
if [ ! -f "$SCRIPT_PATH" ]; then
  echo "Codex usage script not found at $SCRIPT_PATH. Reinstall with: npx ${cliName} update" >&2
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  exec python3 "$SCRIPT_PATH" "$@"
fi

exec python "$SCRIPT_PATH" "$@"
`;
}

function codexHome() {
  return optionValue("--codex-home") || defaultCodexHome;
}

function skillDir() {
  return join(codexHome(), "skills", skillName);
}

function hasFlag(name) {
  return args.includes(name);
}

function wantsHelp() {
  return hasFlag("--help") || hasFlag("-h");
}

function optionValue(name) {
  const exact = args.indexOf(name);
  if (exact !== -1) return args[exact + 1];
  const prefixed = args.find((arg) => arg.startsWith(`${name}=`));
  return prefixed ? prefixed.slice(name.length + 1) : null;
}

function escapePowerShell(value) {
  return value.replaceAll("`", "``").replaceAll('"', '`"');
}

function escapeSingleQuotedShell(value) {
  return value.replaceAll("'", "'\\''");
}

function escapeForMarkdown(value) {
  return value.replaceAll("\\", "\\\\");
}
