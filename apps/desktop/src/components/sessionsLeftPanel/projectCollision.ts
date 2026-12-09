export type Collision = { readonly archived: boolean; readonly existingProjectId: string };

/**
 * What the hub's typed `ProjectCollision` error carries when a Project with the same identity exists. The failure of a
 * rejected promise is `unknown` (it can be `null`, a string, a plain `Error`...): anything that is not that error is `undefined`.
 */
export const collisionOf = (error: unknown): Collision | undefined => {
  if (typeof error !== 'object' || error === null) return undefined;
  const { _tag, archived, existingProjectId } = error as Record<string, unknown>;
  return _tag === 'ProjectCollision' && typeof archived === 'boolean' && typeof existingProjectId === 'string'
    ? { archived, existingProjectId }
    : undefined;
};
