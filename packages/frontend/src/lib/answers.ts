/** Examples of the text formats that exact answer checks read (see the API's automata.ts). */
export const ANSWER_FORMATS = {
  automaton: 'alphabet: a b\nstart: q0\naccept: q1\nq0 a -> q1\nq0 b -> q0\nq1 a, b -> q1',
  regex: 'alphabet: a b\n(a ∪ b)*ab',
}
