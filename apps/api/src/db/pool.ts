import pg from "pg";
import { config } from "../config.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

// An idle connection dying (database restart, network blip) emits 'error' on the
// pool. Unhandled, that crashes the process; the pool replaces the client itself.
pool.on("error", (err) => {
  console.error("[db] idle connection lost:", err.message);
});

export async function query<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {}); // connection may already be gone
    throw err;
  } finally {
    client.release();
  }
}
