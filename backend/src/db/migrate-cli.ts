import db from "../db";
import { runMigrations } from "./migrate";

async function main(): Promise<void> {
  const applied = await runMigrations(db);
  if (applied.length === 0) {
    console.log("Database is up to date.");
    return;
  }
  console.log(`Applied migrations: ${applied.join(", ")}`);
}

void main()
  .catch((error: unknown) => {
    console.error("Migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end().catch(() => undefined);
  });
