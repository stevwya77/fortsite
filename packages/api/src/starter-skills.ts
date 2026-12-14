/**
 * Starter skill graphs, so a new course doesn't begin empty. Based on the
 * public topic list of Stanford CS103 (Mathematical Foundations of Computing).
 * It's a starting point: the AI adds skills as it reads exams, and the
 * student can rename, move or delete any of them.
 *
 * Layer 1 is the foundation; higher layers build on lower ones. `unit` groups
 * skills on the progress map. `requires` names skills this one directly builds on.
 */
export type StarterSkill = { name: string; unit: string; description: string; layer: number; requires: string[] };

const CS103: StarterSkill[] = [
  // Layer 1: language of math
  { name: "Set notation", unit: "Sets, functions and relations", description: "Read and write sets, elements, subsets, unions, intersections, differences and power sets.", layer: 1, requires: [] },
  { name: "Propositional logic", unit: "Logic", description: "Connectives, truth tables, implications, and negating compound statements.", layer: 1, requires: [] },
  { name: "Reading definitions", unit: "Proof techniques", description: "Unpack a formal definition into exactly what must be shown.", layer: 1, requires: [] },

  // Layer 2: first proofs
  { name: "First-order logic", unit: "Logic", description: "Quantifiers, predicates, translating English into logic and negating quantified statements.", layer: 2, requires: ["Propositional logic"] },
  { name: "Direct proof", unit: "Proof techniques", description: "Assume the hypothesis and reason step by step to the conclusion.", layer: 2, requires: ["Reading definitions"] },
  { name: "Proving set relationships", unit: "Sets, functions and relations", description: "Show one set is a subset of, or equal to, another by element-chasing.", layer: 2, requires: ["Set notation", "Direct proof"] },

  // Layer 3: proof techniques and structures
  { name: "Proof by contradiction", unit: "Proof techniques", description: "Assume the statement is false and derive an impossibility.", layer: 3, requires: ["Direct proof", "First-order logic"] },
  { name: "Proof by contrapositive", unit: "Proof techniques", description: "Prove P → Q by proving not Q → not P.", layer: 3, requires: ["Direct proof", "Propositional logic"] },
  { name: "Universal and existential claims", unit: "Proof techniques", description: "Choose arbitrary objects for \"for all\" and construct witnesses for \"there exists\".", layer: 3, requires: ["First-order logic", "Direct proof"] },
  { name: "Functions", unit: "Sets, functions and relations", description: "Injections, surjections, bijections and composition.", layer: 3, requires: ["Reading definitions", "Universal and existential claims"] },
  { name: "Binary relations", unit: "Sets, functions and relations", description: "Reflexive, symmetric, transitive; equivalence relations and strict orders.", layer: 3, requires: ["Reading definitions", "Universal and existential claims"] },
  { name: "Graphs", unit: "Sets, functions and relations", description: "Vertices, edges, paths, cycles, connectivity and colorings.", layer: 3, requires: ["Set notation", "Binary relations"] },

  // Layer 4: counting, infinity, automata
  { name: "Mathematical induction", unit: "Proof techniques", description: "Base case, inductive hypothesis and inductive step, including complete induction.", layer: 4, requires: ["Direct proof", "Universal and existential claims"] },
  { name: "Pigeonhole principle", unit: "Proof techniques", description: "Show some bin must hold several objects, and choose good pigeons and holes.", layer: 4, requires: ["Proof by contradiction", "Functions"] },
  { name: "Cardinality and diagonalization", unit: "Sets, functions and relations", description: "Compare set sizes with functions and show sets are uncountable by diagonal arguments.", layer: 4, requires: ["Functions", "Proof by contradiction"] },
  { name: "DFAs", unit: "Regular languages", description: "Design and trace deterministic finite automata for a language.", layer: 4, requires: ["Set notation"] },

  // Layer 5: regular and context-free languages, Turing machines
  { name: "NFAs", unit: "Regular languages", description: "Design nondeterministic automata and convert them with the subset construction.", layer: 5, requires: ["DFAs"] },
  { name: "Regular expressions", unit: "Regular languages", description: "Write and read regular expressions for a language.", layer: 5, requires: ["DFAs"] },
  { name: "Closure properties", unit: "Regular languages", description: "Show regular languages are closed under operations by building machines.", layer: 5, requires: ["NFAs", "Regular expressions"] },
  { name: "Nonregular languages", unit: "Regular languages", description: "Prove a language isn't regular with distinguishing sets (Myhill-Nerode).", layer: 5, requires: ["DFAs", "Proof by contradiction"] },
  { name: "Context-free grammars", unit: "Grammars and Turing machines", description: "Write grammars for languages and derive strings.", layer: 5, requires: ["Regular expressions"] },
  { name: "Turing machines", unit: "Grammars and Turing machines", description: "Design and trace Turing machines and high-level TM pseudocode.", layer: 5, requires: ["DFAs"] },

  // Layer 6: computability and complexity
  { name: "Decidability and recognizability", unit: "Computability and complexity", description: "Classify languages as in R, RE or co-RE, using deciders, recognizers and verifiers.", layer: 6, requires: ["Turing machines"] },
  { name: "Undecidability by self-reference", unit: "Computability and complexity", description: "Prove a language is undecidable or unrecognizable with a self-referential program.", layer: 6, requires: ["Decidability and recognizability", "Proof by contradiction", "Cardinality and diagonalization"] },
  { name: "P and NP", unit: "Computability and complexity", description: "Polynomial-time deciders and verifiers, and what P = NP would mean.", layer: 6, requires: ["Decidability and recognizability"] },
  { name: "Polynomial-time reductions", unit: "Computability and complexity", description: "Reduce one problem to another and use reductions to show NP-hardness.", layer: 6, requires: ["P and NP", "Graphs"] },
];

export const STARTER_GRAPHS: Record<string, { label: string; skills: StarterSkill[] }> = {
  cs103: { label: "Stanford CS103", skills: CS103 },
};
