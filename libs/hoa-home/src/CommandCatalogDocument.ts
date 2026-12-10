import { Schema } from 'effect';

const CatalogCommandSchema = Schema.Struct({
  description: Schema.optionalKey(Schema.String),
  isSkill: Schema.Boolean,
  name: Schema.String,
});

/** Every command and skill a launch target has advertised, kept across restarts (glossary: Command catalog). */
export const CommandCatalogDocumentSchema = Schema.Struct({
  commands: Schema.Array(CatalogCommandSchema),
});
export type CommandCatalogDocument = typeof CommandCatalogDocumentSchema.Type;
export type CatalogCommand = typeof CatalogCommandSchema.Type;
export const CommandCatalogDocumentJsonString = Schema.fromJsonString(CommandCatalogDocumentSchema, { space: 2 });

/** Key shared by a command across providers: the name without a leading `$`. */
export const catalogCommandKey = (name: string): string => (name.startsWith('$') ? name.slice(1) : name);

const sameCommand = (a: CatalogCommand, b: CatalogCommand): boolean =>
  a.name === b.name && a.isSkill === b.isSkill && a.description === b.description;

/**
 * Union of `known` and `seen` by exact name, so a `review` command and a `$review` skill stay separate entries.
 * A newly seen entry replaces the known one; entries never expire.
 * Returns `known` itself when nothing changed, so callers can skip the write.
 */
export const mergeCommandCatalog = (
  known: CommandCatalogDocument,
  seen: readonly CatalogCommand[],
): CommandCatalogDocument => {
  const byName = new Map(known.commands.map(command => [command.name, command]));
  let changed = false;
  for (const command of seen) {
    const existing = byName.get(command.name);
    const next: CatalogCommand = {
      ...(command.description === undefined ? {} : { description: command.description }),
      isSkill: command.isSkill,
      name: command.name,
    };
    if (existing === undefined || !sameCommand(existing, next)) {
      byName.set(command.name, next);
      changed = true;
    }
  }
  return changed ? { commands: [...byName.values()] } : known;
};
