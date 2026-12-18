import assert from "node:assert/strict";
import { test } from "node:test";

import { annotationText, build, classify, compareStrings, labels } from "../src/graph.js";
import { session } from "./helpers.js";

const BASE = `
  (subclass Relation Entity)
  (subclass Predicate Relation)
  (subclass Function Relation)
  (subclass BinaryPredicate Predicate)
  (subclass UnaryFunction Function)
  (instance subclass BinaryPredicate)
  (instance instance BinaryPredicate)
  (instance parent BinaryPredicate)
  (domain parent 1 Organism)
  (subclass Organism Entity)
  (subclass Animal Organism)
  (instance Fido Animal)`;

async function graph(kif) {
  return build(await session(kif));
}

const hasPair = (pairs, a, b) => pairs.some(([x, y]) => x === a && y === b);

test("binary facts become relationships", async () => {
  const { graph: g, stats } = await graph(BASE);
  assert.ok(hasPair(g.edges.get("subclass"), "Animal", "Organism"));
  assert.ok(hasPair(g.edges.get("instance"), "Fido", "Animal"));
  assert.equal(stats.factEdges, 11);
  assert.deepEqual(g.terms.get("Animal").labels, ["Class"]);
  assert.deepEqual(g.terms.get("Fido").labels, ["Individual"]);
  assert.deepEqual(g.terms.get("parent").labels, ["Relation", "Predicate"]);
});

test("other sentences become axiom nodes", async () => {
  const { graph: g, stats } = await graph(`${BASE}
    (=> (instance ?X Animal) (exists (?P) (parent ?X ?P)))
    (age Fido 3)`);
  // `domain` is ternary, so it is an axiom too.
  assert.equal(stats.axioms, 3);
  const rule = g.axioms.find((a) => !a.fact && a.kif.includes("=>"));
  assert.deepEqual(rule.terms, ["Animal", "instance", "parent"]);
  assert.equal(rule.file, "t.kif");
  assert.equal(rule.line, 14);
  const age = g.axioms.find((a) => a.kif.includes("age"));
  assert.ok(age.fact);
  assert.deepEqual(age.terms, ["Fido", "age"]);
});

test("axiom text keeps row variables as written", async () => {
  const kif =
    "(=> (and (instance ?R Predicate) (?R @ROW)) (exists (?X) (inList ?X (ListFn @ROW))))";
  const { graph: g } = await graph(kif);
  assert.equal(g.axioms[0].kif, kif);
});

test("English annotations become properties", async () => {
  const { graph: g, stats } = await graph(`${BASE}
    (documentation Animal EnglishLanguage "A living &%Organism
       that moves.")
    (documentation Animal FrenchLanguage "Un etre vivant.")
    (termFormat EnglishLanguage Animal "animal")
    (termFormat EnglishLanguage Animal "beast")
    (format EnglishLanguage parent "%2 is a parent of %1")`);
  const animal = g.terms.get("Animal");
  assert.equal(animal.documentation, "A living Organism that moves.");
  assert.notEqual(animal.label, null);
  assert.equal(stats.annotations, 2);
  // French documentation, the second English label, and `format`.
  assert.equal(stats.skipped, 3);
  assert.equal(stats.axioms, 1);
});

test("counts add up", async () => {
  const { graph: g, stats } = await graph(
    `${BASE} (=> (instance ?X Animal) (instance ?X Organism))`,
  );
  assert.equal(
    stats.sentences,
    stats.factEdges + stats.axioms + stats.annotations + stats.skipped,
  );
  const inAxiom = g.axioms.reduce((n, a) => n + a.terms.length, 0);
  assert.equal(stats.relationships, stats.factEdges + inAxiom);
  assert.equal(stats.relationshipTypes, 2 + 1);
});

test("an empty KB is an empty graph", async () => {
  const { graph: g, stats } = await graph("");
  assert.equal(g.terms.size, 0);
  assert.equal(g.axioms.length, 0);
  assert.equal(stats.sentences, 0);
  assert.equal(stats.relationshipTypes, 0);
});

test("annotation text", () => {
  assert.equal(annotationText({ Str: '"a  &%Dog\n  b"' }), "a Dog b");
  assert.equal(annotationText({ Str: '"&% x &%_y"' }), "&% x _y");
  assert.equal(annotationText({ Str: '"  "' }), "");
  assert.equal(annotationText({ Sym: "Dog" }), null);
  assert.equal(annotationText(undefined), null);
});

test("classify", () => {
  const sym = (Sym) => ({ Sym });
  const str = (s) => ({ Str: `"${s}"` });
  const list = (...List) => ({ List });
  assert.deepEqual(classify(list(sym("format"), sym("EnglishLanguage"), sym("p"), str("x"))), {
    skip: true,
  });
  assert.deepEqual(
    classify(list(sym("documentation"), sym("A"), sym("EnglishLanguage"), str("x"))),
    { annotation: { term: "A", text: "x", doc: true } },
  );
  assert.deepEqual(
    classify(list(sym("termFormat"), sym("EnglishLanguage"), sym("A"), str("a"))),
    { annotation: { term: "A", text: "a", doc: false } },
  );
  assert.deepEqual(
    classify(list(sym("documentation"), sym("A"), sym("EnglishLanguage"), sym("B"))),
    { skip: true },
  );
  assert.deepEqual(classify(list(sym("part"), sym("A"), sym("B"))), {
    edge: { rel: "part", from: "A", to: "B" },
  });
  assert.deepEqual(classify(list(sym("part"), sym("A"), { Num: "1" })), { axiom: true });
  assert.deepEqual(classify(list({ Op: "not" }, list(sym("p"), sym("A")))), { axiom: true });
});

test("labels from kinds", () => {
  assert.deepEqual(labels(["class"]), ["Class"]);
  assert.deepEqual(labels(["predicate", "instance"]), ["Relation", "Predicate"]);
  assert.deepEqual(labels(["function"]), ["Relation", "Function"]);
  assert.deepEqual(labels(["class", "relation"]), ["Class", "Relation"]);
  assert.deepEqual(labels(["instance"]), ["Individual"]);
  assert.deepEqual(labels([]), ["Individual"]);
});

test("strings compare by code point", () => {
  assert.ok(compareStrings("Z", "a") < 0);
  assert.ok(compareStrings("\uffff", "\u{10000}") < 0);
  assert.ok(compareStrings("ab", "abc") < 0);
  assert.equal(compareStrings("x", "x"), 0);
});
