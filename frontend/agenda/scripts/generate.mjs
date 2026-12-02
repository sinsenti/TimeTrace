import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import openapiTS, { astToString } from "openapi-typescript";

const schema = JSON.parse(execFileSync("uv", [
  "run", "--project", "../..", "python", "-P", "scripts/export-openapi.py",
], { encoding: "utf8" }));
const path = "src/api.generated.ts";
const source = "// Generated from the FastAPI contracts. Run npm run generate; do not edit.\n\n"
  + astToString(await openapiTS(schema));
if (process.argv.includes("--check")) {
  if (readFileSync(path, "utf8") !== source) {
    console.error(`${path} is stale; run npm run generate`);
    process.exitCode = 1;
  }
} else {
  writeFileSync(path, source);
}
