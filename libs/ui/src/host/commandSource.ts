/** Where an Available Command comes from, read from what the Provider sends (glossary: Command source). */

import { catalogCommandKey } from '@lib/hoa-home';
import type { CatalogCommand } from '@lib/hoa-home';

export type CommandSource =
  | { readonly kind: 'builtin' | 'global' | 'other' | 'project' }
  | { readonly kind: 'plugin'; readonly plugin: string };

/**
 * Claude Code ends a description with `(user)` or `(project)` for commands it loaded from those places, and
 * `(project:dir)` / `(user:dir)` for one in a subdirectory (whose name is then `dir:name`).
 */
const SCOPE_SUFFIX_RE = /\((project|user)(?::[^()]*)?\)\s*$/;

/**
 * ACP has no source field, so this reads the one signal each Provider gives:
 * a `(user)` / `(project)` description suffix is Global / Project (Claude Code); else a `prefix:name` name is a Plugin
 * named by its prefix (an MCP server's skills use the same shape); else a command that is not a skill is Built-in;
 * a skill with no marker (a Codex `$name`) is Other, since Codex does not say whether it is Global or Project.
 */
export const commandSourceOf = (command: Pick<CatalogCommand, 'description' | 'isSkill' | 'name'>): CommandSource => {
  const scope = SCOPE_SUFFIX_RE.exec(command.description ?? '')?.[1];
  if (scope !== undefined) {
    return { kind: scope === 'user' ? 'global' : 'project' };
  }
  const bare = catalogCommandKey(command.name);
  const colon = bare.indexOf(':');
  if (colon > 0) {
    return { kind: 'plugin', plugin: bare.slice(0, colon) };
  }
  return { kind: command.isSkill ? 'other' : 'builtin' };
};

/** Group identity and heading of a source (a Plugin group per plugin name). */
export const sourceGroupOf = (source: CommandSource): { readonly key: string; readonly title: string } => {
  switch (source.kind) {
    case 'builtin':
      return { key: 'builtin', title: 'Built-in' };
    case 'global':
      return { key: 'global', title: 'Global' };
    case 'project':
      return { key: 'project', title: 'Project' };
    case 'plugin':
      return { key: `plugin:${source.plugin}`, title: `Plugin: ${source.plugin}` };
    case 'other':
      return { key: 'other', title: 'Other' };
  }
};
