import { OS } from '@lib/context-services';
import { Effect, Option, Redacted, Schema } from 'effect';
import { Path } from 'effect/Path';
import { ChildProcess } from 'effect/process';

import { MAX_SUBAGENT_WAIT_MS } from '../protocol.ts';
/**
 * Provider ACP launch command: adapter resource entry (`node` + shim),
 * or native Vendor CLI (`cursor-agent acp`, `agy acp`).
 */
import { ACP_ADAPTER_VERSION, CODE_NAMESPACE } from '../telemetryKeys.ts';
import type { AcpAdapterLaunchTarget, AgentLaunchTarget } from './agentLaunchTarget.ts';
import { MissingLaunchPrerequisite, requireExecutableOnPath } from './findExecutableOnPath.ts';
import { npmAdapterEntryRelativePath, resolveActiveRuntime } from './providerRuntime.ts';
import { runCapturedProcess } from './runCapturedProcess.ts';
import { annotateLaunchTargetLogs } from './sessionTelemetry.ts';
import { requireVendorCliAuthenticated } from './vendorCliAuth.ts';

/** Claude's per-request MCP timer (default 60 s) must outlast the foreground subagent bound, or the call dies first. */
const CLAUDE_MCP_TOOL_TIMEOUT_MS = MAX_SUBAGENT_WAIT_MS + 30_000;

declare const process: { readonly env: Record<string, string | undefined> };

const pipedSpawnOptions = {
  extendEnv: true,
  stderr: 'inherit' as const,
  stdin: 'pipe' as const,
  stdout: 'pipe' as const,
};

/** Root CLI auth flags before `acp` — docs: `agent --api-key "$CURSOR_API_KEY" acp`. */
const cursorAcpArgs = (env: Readonly<Record<string, string | undefined>>): (string | Redacted.Redacted)[] => {
  const args: (string | Redacted.Redacted)[] = [];
  const apiKey = env.CURSOR_API_KEY;
  if (apiKey !== undefined && apiKey.length > 0) {
    args.push('--api-key', Redacted.make(apiKey));
  }
  const authToken = env.CURSOR_AUTH_TOKEN;
  if (authToken !== undefined && authToken.length > 0) {
    args.push('--auth-token', Redacted.make(authToken));
  }
  args.push('acp');
  return args;
};

/** Adapter entry inside the active runtime (`~/.hoa/providers/<id>/current.json`), re-read on every spawn. */
const resolveAdapterEntry = Effect.fn('resolveAdapterEntry')(
  function* (launchTarget: AcpAdapterLaunchTarget) {
    const path = yield* Path;
    const active = yield* resolveActiveRuntime(launchTarget);
    const entry = path.join(active.runtimeDir, npmAdapterEntryRelativePath(launchTarget));
    yield* Effect.logInfo('Resolved ACP adapter entry').pipe(
      Effect.annotateLogs({ [ACP_ADAPTER_VERSION]: active.version, entry: Redacted.make(entry) }),
      annotateLaunchTargetLogs(launchTarget),
    );
    return entry;
  },
  Effect.annotateLogs({ [CODE_NAMESPACE]: 'acpLaunchCommand' }),
);

type VendorCliAdapter = {
  readonly envKey: string;
  /** Extra adapter env beyond the vendor CLI path. */
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly executable: string;
  readonly launchTarget: 'claude-agent-acp' | 'codex-acp';
};

const makeVendorCliAdapterCommand = Effect.fn('makeVendorCliAdapterCommand')(function* (
  adapter: VendorCliAdapter,
  entry: string,
) {
  const vendorPath = yield* requireExecutableOnPath(adapter.executable);
  yield* requireVendorCliAuthenticated(adapter.launchTarget, vendorPath);
  yield* Effect.logDebug('adapter env', { [adapter.envKey]: Redacted.make(vendorPath) }).pipe(
    annotateLaunchTargetLogs(adapter.launchTarget),
  );
  return ChildProcess.make('node', [Redacted.make(entry)], {
    ...pipedSpawnOptions,
    env: { ...adapter.extraEnv, [adapter.envKey]: vendorPath },
  });
});

const makeCursorNativeCommand = Effect.fn('makeCursorNativeCommand')(function* () {
  const vendorPath = yield* requireExecutableOnPath('cursor-agent');
  yield* requireVendorCliAuthenticated('cursor-acp', vendorPath);
  const os = yield* OS;
  return ChildProcess.make('cursor-agent', cursorAcpArgs(os.env()), pipedSpawnOptions);
});

/** Bound the version probe so a hung CLI cannot block bootstrap. */
const AGY_VERSION_TIMEOUT = '3 seconds' as const;

/** `agy --version` output: optional `v`, `major.minor.patch`, then any suffix (prerelease, build or extra text). */
const decodeAgyVersion = Schema.decodeUnknownOption(
  Schema.TemplateLiteralParser([
    Schema.Literals(['v', '']),
    Schema.Int,
    '.',
    Schema.Int,
    '.',
    Schema.Int,
    Schema.String,
  ]),
);

/**
 * `agy acp` first shipped in 1.5.0. Only a version read as older blocks the launch: a failed, slow or unrecognised
 * `agy --version` continues, so a change in its output cannot break a working install.
 */
const requireAgyWithAcp = Effect.fn('requireAgyWithAcp')(function* () {
  const result = yield* runCapturedProcess('agy', ['--version']).pipe(
    Effect.timeoutOption(AGY_VERSION_TIMEOUT),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isNone(result) || result.value.exitCode !== 0) {
    return;
  }
  const parsed = decodeAgyVersion(result.value.stdout.trim());
  if (Option.isNone(parsed)) {
    return;
  }
  const [, major, , minor, , patch, suffix] = parsed.value;
  // A prerelease of the minimum (1.5.0-rc.1) sorts before 1.5.0 itself, so it is too old.
  const prerelease = /^-[\w.-]*/.exec(suffix)?.[0] ?? '';
  const tooOld = major < 1 || (major === 1 && (minor < 5 || (minor === 5 && patch === 0 && prerelease !== '')));
  if (tooOld) {
    return yield* new MissingLaunchPrerequisite({
      executable: 'agy',
      message: `\`agy\` ${String(major)}.${String(minor)}.${String(patch)}${prerelease} is too old (need 1.5.0 or later). Run \`agy update\` in a terminal, then Recheck`,
    });
  }
});

/**
 * The vendor CLI on PATH, spawned as exactly `agy acp` (Antigravity CLI 1.5.0+). Sign-in is the CLI's own
 * (`agy acp --login`), so there is no auth probe: a signed-out CLI answers `auth_required` over ACP.
 */
const makeAntigravityNativeCommand = Effect.fn('makeAntigravityNativeCommand')(function* () {
  yield* requireExecutableOnPath('agy');
  yield* requireAgyWithAcp();
  return ChildProcess.make('agy', ['acp'], pipedSpawnOptions);
});

/** Env var naming the scripted mock agent entry (`libs/mock-acp-agent/src/main.ts`), set by the live-app test launcher. */
const MOCK_ACP_ENTRY_ENV = 'HOA_MOCK_ACP_ENTRY';

/**
 * Test-only: the scripted mock ACP agent as a stdio process. No PATH or sign-in probes and no credentials. The
 * scenario comes from `HOA_MOCK_ACP_SCENARIO`, which the mock reads from the inherited environment.
 */
const makeMockAcpCommand = /* @__PURE__ */ Effect.fn('makeMockAcpCommand')(function* () {
  const os = yield* OS;
  const entry = os.env()[MOCK_ACP_ENTRY_ENV];
  if (entry === undefined || entry === '') {
    return yield* new MissingLaunchPrerequisite({
      executable: 'mock-acp',
      message: `${MOCK_ACP_ENTRY_ENV} is not set: start the app with the live-app test launcher`,
    });
  }
  return ChildProcess.make('node', [entry], pipedSpawnOptions);
});

/** Resolve PATH/auth prerequisites and return the ACP spawn command for a launch target. */
export const makeAcpLaunchCommand = Effect.fn('makeAcpLaunchCommand')(
  function* (launchTarget: AgentLaunchTarget) {
    yield* Effect.logInfo('Building ACP launch command').pipe(annotateLaunchTargetLogs(launchTarget));

    if (launchTarget === 'cursor-acp') {
      return yield* makeCursorNativeCommand();
    }

    if (launchTarget === 'antigravity-acp') {
      return yield* makeAntigravityNativeCommand();
    }

    if (launchTarget === 'mock-acp') {
      // Inline compile-time check (Vite `define`): in a release build the mock launch code is dead and dropped.
      return process.env.HOA_MOCK_ACP === 'true'
        ? yield* makeMockAcpCommand()
        : yield* new MissingLaunchPrerequisite({ executable: 'mock-acp', message: 'Not available in this build' });
    }

    yield* requireExecutableOnPath('node');
    const entry = yield* resolveAdapterEntry(launchTarget);

    switch (launchTarget) {
      case 'claude-agent-acp':
        return yield* makeVendorCliAdapterCommand(
          {
            envKey: 'CLAUDE_CODE_EXECUTABLE',
            executable: 'claude',
            extraEnv: {
              CLAUDE_CODE_THINKING_DISPLAY: 'summarized',
              MCP_TOOL_TIMEOUT: String(CLAUDE_MCP_TOOL_TIMEOUT_MS),
            },
            launchTarget,
          },
          entry,
        );
      case 'codex-acp':
        return yield* makeVendorCliAdapterCommand({ envKey: 'CODEX_PATH', executable: 'codex', launchTarget }, entry);
    }
  },
  Effect.annotateLogs({ [CODE_NAMESPACE]: 'acpLaunchCommand' }),
  Effect.tapError(error => Effect.logError('makeAcpLaunchCommand failed', error)),
);
