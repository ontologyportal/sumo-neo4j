/**
 * A SUMO knowledge base as a property graph.
 *
 * Every SUMO term is a node, labelled `Class`, `Relation` (`Predicate` /
 * `Function`) or `Individual` by its kind, with its English `termFormat` as
 * `label` and its English `documentation` as `documentation`.  A ground
 * binary fact `(r a b)` between two terms is an `a -[r]-> b` relationship.
 * Every other sentence is an axiom node (a fact when ground and atomic, a
 * rule otherwise) holding its SUO-KIF text and source position, with an
 * `inAxiom` relationship from each term it mentions.  `format` statements and
 * non-English `documentation` / `termFormat` strings are skipped.
 *
 * @module
 */

import { basename } from "node:path";

/**
 * Compare two strings by Unicode code point (the order of their UTF-8
 * bytes), not by UTF-16 code unit as `<` does.
 */
export function compareStrings(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    // Surrogates (U+D800-U+DFFF) encode code points above U+FFFF, so they
    // sort after U+E000-U+FFFF.
    if (x >= 0xd800) x += x <= 0xdfff ? 0x2000 : -0x800;
    if (y >= 0xd800) y += y <= 0xdfff ? 0x2000 : -0x800;
    return x - y;
  }
  return a.length - b.length;
}

/** The members of `items` in code point order. */
export function sorted(items) {
  return [...items].sort(compareStrings);
}

/** Characters Rust's `char::is_whitespace` accepts (Unicode White_Space). */
const WS = "\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const WORDS = new RegExp(`[^${WS}]+`, "g");

/**
 * The text of a string literal term on one line: without its quotes, its
 * whitespace runs collapsed to single spaces, and its `&%Term` links as
 * plain names (every `&%` directly followed by an ASCII alphanumeric or `_`
 * is removed, as sigmakee's `parse_doc_spans` reads the markup).  `null`
 * for any other term.
 */
export function annotationText(term) {
  if (!term || typeof term.Str !== "string") return null;
  const s = term.Str;
  const inner = s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;
  return (inner.match(WORDS) ?? []).join(" ").replace(/&%(?=[A-Za-z0-9_])/g, "");
}

function symbol(term) {
  return term && typeof term.Sym === "string" ? term.Sym : null;
}

/**
 * What a root sentence becomes: `{skip}`, `{annotation: {term, text, doc}}`,
 * `{edge: {rel, from, to}}` or `{axiom}`.
 */
export function classify(sentence) {
  const els = sentence.List ?? [];
  const head = symbol(els[0]);
  if (head === null) return { axiom: true };
  const arity = els.length - 1;
  let annotation = null;
  if (head === "format") return { skip: true };
  if (head === "documentation" && arity === 3) annotation = [els[1], els[2], true];
  if (head === "termFormat" && arity === 3) annotation = [els[2], els[1], false];
  if (annotation) {
    const [term, lang, doc] = annotation;
    const english = symbol(lang)?.startsWith("English") ?? false;
    const name = symbol(term);
    const text = annotationText(els[3]);
    return english && name !== null && text !== null
      ? { annotation: { term: name, text, doc } }
      : { skip: true };
  }
  if (arity === 2) {
    const [rel, from, to] = els.map(symbol);
    if (rel !== null && from !== null && to !== null) return { edge: { rel, from, to } };
  }
  return { axiom: true };
}

/** Every symbol in `term`, the head included, added to `out`. */
function collectSymbols(term, out) {
  if (typeof term.Sym === "string") out.add(term.Sym);
  else if (term.List) for (const t of term.List) collectSymbols(t, out);
  return out;
}

function isGround(term) {
  if (term.Var) return false;
  return term.List ? term.List.every(isGround) : true;
}

/** Neo4j labels after `Term`, from sigmakee's kinds of the term. */
export function labels(kinds) {
  const out = [];
  if (kinds.includes("class")) out.push("Class");
  const predicate = kinds.includes("predicate");
  const fn = kinds.includes("function");
  if (predicate || fn || kinds.includes("relation")) {
    out.push("Relation");
    if (predicate) out.push("Predicate");
    if (fn) out.push("Function");
  }
  if (out.length === 0) out.push("Individual");
  return out;
}

/**
 * @typedef {object} TermNode
 * @property {string[]} labels Neo4j labels after `Term`
 * @property {string | null} label English `termFormat`
 * @property {string | null} documentation English `documentation`
 *
 * @typedef {object} AxiomNode
 * @property {string} kif the sentence as written in its source, on one line
 * @property {string | null} file source file name, without its directory
 * @property {number | null} line 1-based source line
 * @property {boolean} fact ground and atomic, rather than anything else
 * @property {string[]} terms the symbols it mentions, in code point order
 *
 * @typedef {object} Graph
 * @property {Map<string, TermNode>} terms
 * @property {Map<string, Array<[string, string]>>} edges relationship type
 *   to its distinct `[from, to]` pairs
 * @property {AxiomNode[]} axioms in sentence-id order
 *
 * @typedef {object} Neo4jStats
 * @property {number} sentences root sentences considered
 * @property {number} factEdges ground binary facts written as relationships
 * @property {number} axioms sentences written as axiom nodes
 * @property {number} annotations `documentation` / `termFormat` sentences
 *   written as node properties
 * @property {number} skipped sentences not written (`format`, non-English
 *   strings, a second English label or documentation for the same term)
 * @property {number} terms term nodes
 * @property {number} relationships relationships of every type, `inAxiom`
 *   included
 * @property {number} relationshipTypes distinct relationship types
 */

/**
 * The graph of every root sentence of `kb` (a `sigmakee/sdk` `Session`), in
 * sentence-id order, and its counts.
 *
 * @returns {{ graph: Graph, stats: Neo4jStats }}
 */
export function build(kb) {
  const sentences = kb.rootSentences();
  const sources = kb.rootSentenceSources();
  const terms = new Map();
  const edgeKeys = new Map();
  const axioms = [];
  const stats = {
    sentences: sentences.length,
    factEdges: 0,
    axioms: 0,
    annotations: 0,
    skipped: 0,
    terms: 0,
    relationships: 0,
    relationshipTypes: 0,
  };
  const term = (name) => {
    let node = terms.get(name);
    if (!node) {
      node = { labels: [], label: null, documentation: null };
      terms.set(name, node);
    }
    return node;
  };

  sentences.forEach((s, i) => {
    const kind = classify(s);
    if (kind.skip) {
      stats.skipped += 1;
    } else if (kind.annotation) {
      const { term: name, text, doc } = kind.annotation;
      const node = term(name);
      const slot = doc ? "documentation" : "label";
      if (node[slot] === null) {
        node[slot] = text;
        stats.annotations += 1;
      } else {
        stats.skipped += 1;
      }
    } else if (kind.edge) {
      const { rel, from, to } = kind.edge;
      term(rel);
      term(from);
      term(to);
      let pairs = edgeKeys.get(rel);
      if (!pairs) {
        pairs = new Map();
        edgeKeys.set(rel, pairs);
      }
      pairs.set(JSON.stringify([from, to]), [from, to]);
      stats.factEdges += 1;
    } else {
      const names = sorted(collectSymbols(s, new Set()));
      for (const name of names) term(name);
      const src = sources[i];
      axioms.push({
        kif: src.kif,
        file: src.file === null ? null : basename(src.file),
        line: src.line,
        fact: !s.List?.[0]?.Op && isGround(s),
        terms: names,
      });
      stats.axioms += 1;
    }
  });

  for (const [name, node] of terms) node.labels = labels(kb.symbolKinds(name));
  const edges = new Map();
  for (const rel of sorted(edgeKeys.keys())) {
    const pairs = [...edgeKeys.get(rel).values()].sort(
      (a, b) => compareStrings(a[0], b[0]) || compareStrings(a[1], b[1]),
    );
    edges.set(rel, pairs);
  }
  const sortedTerms = new Map(sorted(terms.keys()).map((n) => [n, terms.get(n)]));

  stats.terms = sortedTerms.size;
  const inAxiom = axioms.reduce((n, a) => n + a.terms.length, 0);
  let factRelationships = 0;
  for (const pairs of edges.values()) factRelationships += pairs.length;
  stats.relationships = inAxiom + factRelationships;
  stats.relationshipTypes = edges.size + (inAxiom > 0 ? 1 : 0);
  return { graph: { terms: sortedTerms, edges, axioms }, stats };
}
