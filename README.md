# SUMO as a Neo4j graph

Cypher scripts that load the [Suggested Upper Merged Ontology (SUMO)](https://www.ontologyportal.org)
into [Neo4j](https://neo4j.com) as a property graph.  A graph database cannot express SUMO's
logic, so the scripts keep SUMO's terms and ground binary facts as a navigable graph and
carry every other axiom along as text, linked to the terms it uses.  **The SUO-KIF source in
[ontologyportal/sumo](https://github.com/ontologyportal/sumo) is authoritative.**

## Files

| file | source | term nodes | axiom nodes | relationships | relationship types |
|---|---|---:|---:|---:|---:|
| `Merge.cypher` | `Merge.kif` (the upper ontology) | 1,311 | 2,141 | 10,740 | 15 |
| `Merge-Mid.cypher` | `Merge.kif` + `Mid-level-ontology.kif` | 3,749 | 5,567 | 31,456 | 31 |
| `SUMO.cypher` | Merge, Mid-level and 54 domain ontologies (56 files) | 26,079 | 37,484 | 163,144 | 98 |

Translated from [ontologyportal/sumo@d1ed0e20](https://github.com/ontologyportal/sumo/commit/d1ed0e20)
by `sumo translate --neo4j` in [sigma-rs](https://github.com/ontologyportal/sigma-rs).
`SHA256SUMS` lists the files' checksums.

## Loading

Load a script into an **empty** Neo4j 5 (or later) database:

```bash
cypher-shell -u neo4j -p PASSWORD -f SUMO.cypher
```

The script creates two uniqueness constraints, then the nodes, then the relationships, in
batches of 1,000 rows per transaction.  In testing `Merge.cypher` loaded in about 10
seconds and `SUMO.cypher` in under 3 minutes.  Load only one of the three files into a
database: they overlap.

## The graph

| SUMO | Neo4j |
|---|---|
| a term | a `:Term` node with `name`; `label` (its English `termFormat`), `documentation` (its English `documentation`) and `url` (its page in the Sigma browser) when known |
| a class | `:Term:Class` |
| a relation | `:Term:Relation`, plus `:Predicate` or `:Function` |
| anything else | `:Term:Individual` |
| `(r a b)`, ground, with terms `a` and `b` | `(a)-[:r]->(b)`, e.g. `(:Term {name:'Human'})-[:subclass]->(:Term {name:'Hominid'})` |
| any other sentence | an `:Axiom` node with `id`, `kif` (its SUO-KIF text), `file` and `line`; `:Fact` when it is ground and atomic (e.g. `(domain parent 1 Organism)`), `:Rule` otherwise |
| a term used in an axiom | `(term)-[:inAxiom]->(axiom)` |

`format` statements and documentation and `termFormat` strings in languages other than
English are not included.  Relationship types are SUMO's relation names exactly as
written, so use backticks for any that need them in Cypher.

## Example queries

```cypher
// Every superclass of Human
MATCH p = (:Term {name: 'Human'})-[:subclass*]->(:Term {name: 'Entity'})
RETURN [n IN nodes(p) | n.name];

// What a term means, and the rules that use it
MATCH (t:Term {name: 'Animal'})
OPTIONAL MATCH (t)-[:inAxiom]->(r:Rule)
RETURN t.documentation, collect(r.file + ':' + r.line + ' ' + r.kif)[..5];

// Terms that appear in axioms together with Water
MATCH (:Term {name: 'Water'})-[:inAxiom]->(:Axiom)<-[:inAxiom]-(other:Term)
RETURN other.name, count(*) AS shared ORDER BY shared DESC LIMIT 20;
```

## Validation

Each script was loaded with `cypher-shell` into an empty Neo4j Community 2026.11.0
database.  All three loaded without errors, and the numbers of term nodes, axiom nodes,
relationships and relationship types in the database equal the exporter's own counts
above.

## Differences from Sigma's earlier Neo4j export

Java SigmaKEE produced a Neo4j graph with `KButilities -r` and `SUMOtoNeo.py`.  This export
keeps its model of terms and ground binary facts, with these changes:

- Every axiom that is not a binary fact is an `:Axiom` node with its text and source
  position.  The earlier export instead joined every pair of terms in an axiom with a
  `link` relationship, which grows with the square of the axiom's size and does not record
  which axiom connects two terms.  The same information is now a two-step query (the
  third example above).
- Text is written as properly escaped Cypher strings.  Term names are kept exactly
  (the earlier export replaced `-` with `_`).
- Nodes are created in batches against a uniqueness constraint, so loading takes
  minutes instead of hours, and the script needs no Python or driver: only `cypher-shell`.

## License

SUMO is copyright Articulate Software and others, and released under the GNU General Public
License; see [ontologyportal/sumo](https://github.com/ontologyportal/sumo).  These
translations are derived from it under the same terms.  Users consent to credit SUMO in
any writings, briefings, publications, presentations, or other representations of
software or work that uses it.
