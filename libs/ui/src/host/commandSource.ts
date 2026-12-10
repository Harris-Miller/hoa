/** Where an Available Command comes from, read from what the Provider sends (glossary: Command source). */

import { catalogCommandKey } from '@lib/hoa-home';
import type { CatalogCommand } from '@lib/hoa-home';

export type CommandSource =
  | { readonly kind: 'builtin' | 'global' | 'other' | 'project' }
  | { readonly kind: 'plugin'; readonly plugin: string };

/** Claude Code ends a description with `(user)` or `(project)` for skills it loaded from those places. */
const SCOPE_SUFFIX_RE = /\((project|user)\)\s*$/;

/**
 * ACP has no source field, so this reads the one signal each Provider gives:
 * a `plugin:name` command is a Plugin; a `(user)` / `(project)` description suffix is Global / Project (Claude Code);
 * a command that is not a skill is Built-in; a skill with no marker (a Codex `$name`) is Other, since Codex does not
 * say whether it is Global or Project.
 */
export const commandSourceOf = (command: Pick<CatalogCommand, 'description' | 'isSkill' | 'name'>): CommandSource => {
  const bare = catalogCommandKey(command.name);
  const colon = bare.indexOf(':');
  if (colon > 0) {
    return { kind: 'plugin', plugin: bare.slice(0, colon) };
  }
  const scope = SCOPE_SUFFIX_RE.exec(command.description ?? '')?.[1];
  if (scope !== undefined) {
    return { kind: scope === 'user' ? 'global' : 'project' };
  }
  return { kind: command.isSkill ? 'other' : 'builtin' };
};
