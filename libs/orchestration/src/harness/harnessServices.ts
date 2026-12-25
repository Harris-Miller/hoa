/** The host services a running Backend harness itself needs; a window's `HostServices` covers them, as does the Hub. */
import type { OS } from '@lib/context-services';
import type { FileSystem } from 'effect/FileSystem';
import type { Path } from 'effect/Path';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

export type HarnessServices = ChildProcessSpawner | FileSystem | OS | Path;
