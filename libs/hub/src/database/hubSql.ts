import type { SqliteClient } from '@effect/sql-sqlite-node';
import type { SqlClient } from 'effect/sql';

/** The hub's one database connection: the SQL tag plus the driver's online `backup()`. */
export type HubSql = SqliteClient.SqliteClient & SqlClient.SqlClient;
