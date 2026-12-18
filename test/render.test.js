import assert from "node:assert/strict";
import { test } from "node:test";

import { toNeo4j } from "../src/index.js";
import { cypherString, relType } from "../src/render.js";
import { session } from "./helpers.js";

test("strings are escaped", () => {
  assert.equal(cypherString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
  assert.equal(cypherString("\u0001\u007f\u009f"), '"\\u0001\\u007f\\u009f"');
  assert.equal(cypherString("caf\u00e9 \u{1f600}"), '"caf\u00e9 \u{1f600}"');
  assert.equal(relType("part`of"), "`part``of`");
});

test("an empty KB is only constraints", async () => {
  const { text, stats } = toNeo4j(await session(""));
  assert.equal(stats.terms, 0);
  assert.ok(!text.includes("UNWIND"));
  assert.equal(text.match(/CREATE CONSTRAINT/g).length, 2);
});

test("script creates constraints, nodes, then relationships", async () => {
  const kb = await session(`(subclass Animal Entity)
    (instance Fido Animal)
    (documentation Animal EnglishLanguage "A 'living' thing.")
    (=> (instance ?X Animal) (instance ?X Entity))`);
  const { text } = toNeo4j(kb);
  const pos = (needle) => {
    const i = text.indexOf(needle);
    assert.ok(i >= 0, `missing ${needle} in\n${text}`);
    return i;
  };
  assert.ok(pos("CREATE CONSTRAINT term_name") < pos("CREATE (t:Term"));
  assert.ok(pos("CREATE (t:Term") < pos("CREATE (a:Axiom:Rule)"));
  assert.ok(pos("CREATE (a:Axiom:Rule)") < pos("CREATE (a)-[:`subclass`]->(b)"));
  assert.ok(pos("CREATE (a)-[:`subclass`]->(b)") < pos("[:inAxiom]"));
  assert.ok(text.includes('url: "https://sigma.ontologyportal.org'));
  assert.ok(text.includes("documentation: \"A 'living' thing.\""));
  assert.ok(text.includes('["Fido", "Animal"]'));
  assert.ok(text.includes('[1, ["Animal", "Entity", "instance"]]'));
});

test("batches split rows", async () => {
  const kb = await session("(instance A C) (instance B C) (instance D C)");
  const { text } = toNeo4j(kb, { batchSize: 2, browseUrl: null });
  assert.equal(text.match(/CREATE \(a\)-\[:`instance`\]->\(b\);/g).length, 2);
  assert.ok(!text.includes("url:"));
});

test("a zero batch size is one row per statement", async () => {
  const kb = await session("(instance A C) (instance B C)");
  const { text } = toNeo4j(kb, { batchSize: 0 });
  assert.equal(text.match(/CREATE \(a\)-\[:`instance`\]->\(b\);/g).length, 2);
});
