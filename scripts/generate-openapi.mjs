import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildOpenApiSpec } from "../src/http/openapi.ts";

const outputPath = resolve(import.meta.dirname, "..", "openapi.json");
writeFileSync(outputPath, `${JSON.stringify(buildOpenApiSpec(), null, 2)}\n`, "utf8");
console.log(`Wrote ${outputPath}`);
