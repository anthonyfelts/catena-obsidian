// The developer's own vault and library, for tests that are skipped without them.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const saved = join(dirname(fileURLToPath(import.meta.url)), "..", ".catena-vault");

export const VAULT =
  process.env.CATENA_VAULT ?? (existsSync(saved) ? readFileSync(saved, "utf8").trim() : "/nonexistent/vault");
export const LIBRARY = process.env.CATENA_LIBRARY ?? join(dirname(VAULT), "library");
