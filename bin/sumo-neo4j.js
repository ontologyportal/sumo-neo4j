#!/usr/bin/env node
/**
 * sumo-neo4j [options] PATH...: translate the KIF files (and directories of
 * `.kif` files) named by PATH to a Cypher script that loads them into Neo4j.
 */
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { DEFAULT_BROWSE_URL, loadKb, summary, toNeo4j } from "../src/index.js";

const USAGE = `Usage: sumo-neo4j [options] PATH...

Translate the SUO-KIF files and directories of .kif files named by PATH to a
Cypher script that loads them into an empty Neo4j database as a property
graph (cypher-shell -f FILE).

Options:
  -b, --batch-size N   rows per UNWIND statement (default 1000)
  -u, --url PREFIX     prefix of each term's url property
                       (default ${DEFAULT_BROWSE_URL})
      --no-url         do not give terms a url property
  -o, --output FILE    write the script to FILE instead of stdout
  -q, --quiet          do not print load diagnostics
  -h, --help           show this help`;

function fail(message) {
  process.stderr.write(`sumo-neo4j: ${message}\n\n${USAGE}\n`);
  process.exit(2);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      "batch-size": { type: "string", short: "b", default: "1000" },
      url: { type: "string", short: "u", default: DEFAULT_BROWSE_URL },
      "no-url": { type: "boolean", default: false },
      output: { type: "string", short: "o" },
      quiet: { type: "boolean", short: "q", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
} catch (e) {
  fail(e.message);
}
const { values: opts, positionals: paths } = parsed;
if (opts.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
const batchSize = Number(opts["batch-size"]);
if (!Number.isInteger(batchSize) || batchSize < 0) {
  fail(`invalid batch size '${opts["batch-size"]}'`);
}
if (paths.length === 0) fail("no KIF files given");

const { kb, errors } = await loadKb(paths);
if (!opts.quiet) {
  for (const e of errors) process.stderr.write(`${e}\n`);
}
const { text, stats } = toNeo4j(kb, {
  batchSize,
  browseUrl: opts["no-url"] ? null : opts.url,
});
if (opts.output) await writeFile(opts.output, text);
else process.stdout.write(text);
process.stderr.write(`${summary(stats)}\n`);
