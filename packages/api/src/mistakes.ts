/**
 * Common CS103 mistakes, each with a short lesson, for Focus Mode. When a step
 * is wrong, the tutor may name one of these (tutor.ts), and the student can
 * take its lesson and come back to the step (practice/focus.ts).
 *
 * The lessons are written here, ahead of time, instead of by the AI: they can be
 * checked by a person, open at once, cost no AI calls, and can't give away the
 * answer to the student's question. All wording and examples are our own.
 *
 * Text is Markdown with LaTeX between $ signs. It's in String.raw templates
 * (`md`), so LaTeX needs no doubled backslashes. Keep them to plain ASCII: Bun
 * turns other characters, such as a one-character ellipsis, into \u codes there.
 */
export type Choice = { text: string; right?: true; /** Shown after picking it. */ note: string };

export type ChoiceQuestion = { prompt: string; choices: Choice[] };

/** A problem done alone, checked by the AI against `reference` and `lookFor`, which stay on the server. */
export type AloneProblem = { prompt: string; reference: string; lookFor: string };

export type Mistake = {
  key: string;
  /** The mistake fits questions that use any of these skills (names from the starter graph). */
  skills: string[];
  /** For the AI: how to recognize it, and correct work that can look like it. */
  looksLike: string;
  notThis: string;
  lesson: {
    title: string;
    /** Was it a slip or a real mix-up? One try. */
    quick: ChoiceQuestion;
    /** The same idea explained two ways, 50 to 100 words each. The second is for "explain it another way". */
    explanations: [string, string];
    /** Fill in only the piece that went wrong. ____ marks the blank. */
    guided: ChoiceQuestion;
    /** Done without help. The second is for after the other explanation. */
    alone: [AloneProblem, AloneProblem];
  };
};

const md = String.raw;
const paragraphs = (...parts: string[]) => parts.join("\n\n");
const bullets = (...items: string[]) => items.map((i) => `- ${i}`).join("\n");

export const MISTAKES: Mistake[] = [
  {
    key: "assumes_next_case",
    skills: ["Mathematical induction"],
    looksLike:
      "The inductive step assumes P(k+1), or starts from the claim for k+1 and works back to something known, instead of assuming P(k) and proving P(k+1).",
    notThis:
      "Assuming P(k-1) and proving P(k) is correct, and so is complete induction (assuming P(0) through P(k)). Stating P(k+1) as the goal ('we want to show') is correct too.",
    lesson: {
      title: "What the inductive hypothesis assumes",
      quick: {
        prompt: md`You're proving by induction that $P(n)$ is true for every natural number $n$. In the inductive step, what do you get to assume?`,
        choices: [
          { text: md`$P(k + 1)$`, note: md`That's the case the inductive step has to prove, so it can't be assumed.` },
          { text: md`$P(k)$, for one arbitrary $k$`, right: true, note: md`You assume one case, then show that it leads to the next one.` },
          { text: md`$P(n)$, for every $n$`, note: md`That's the whole theorem. Assuming it leaves nothing to prove.` },
        ],
      },
      explanations: [
        paragraphs(
          md`It's tempting to write down the $k + 1$ case and work from there, because that's the case you care about. But a proof that starts from $P(k + 1)$ has assumed its own goal.`,
          md`Picture a row of dominoes. The inductive step shows one thing: whenever a domino falls, it knocks over the next one. So you're given one fallen domino, and you show that the next one falls.`,
          bullets(md`**Assume:** $P(k)$, for one arbitrary $k$`, md`**Prove:** $P(k + 1)$`),
        ),
        paragraphs(
          md`Think of the inductive step as its own small proof of an if-then statement: **if** $P(k)$ is true, **then** $P(k + 1)$ is true. You assume the "if" part and work toward the "then" part.`,
          md`$P(k + 1)$ can still appear near the top, as long as you label it as the goal: "We want to show that..." What matters is how you use it. Every line after your assumption should follow from $P(k)$ or from something already known, never from $P(k + 1)$.`,
        ),
      ],
      guided: {
        prompt: paragraphs(
          md`You're proving that $2 + 4 + \cdots + 2n = n(n + 1)$ for every integer $n \ge 1$. Fill in the inductive hypothesis.`,
          md`Assume that for some integer $k \ge 1$, $2 + 4 + \cdots + 2k =$ ____`,
        ),
        choices: [
          { text: md`$(k + 1)(k + 2)$`, note: md`That's the total when the sum goes one term further, up to $2(k + 1)$. It belongs to the case you have to prove.` },
          { text: md`$n(n + 1)$`, note: md`The hypothesis is about one particular case, $k$. Every $n$ in the claim becomes a $k$.` },
          { text: md`$k(k + 1)$`, right: true, note: md`Every $n$ in the claim became a $k$, which describes the one case you're assuming.` },
        ],
      },
      alone: [
        {
          prompt: md`You're proving that $3^n \ge 2n + 1$ for every natural number $n$. Write the inductive hypothesis, then write what you need to show next. You don't need to prove it.`,
          reference: "Assume 3^k >= 2k + 1 for an arbitrary natural number k. Show 3^(k+1) >= 2(k+1) + 1, which is 2k + 3.",
          lookFor: "The k case (and only that case) is assumed, and the k+1 case is stated as the goal. Any variable name is fine.",
        },
        {
          prompt: md`You're proving that $n^3 + 2n$ is divisible by 3 for every natural number $n$. Write the inductive hypothesis, then write what you need to show next. You don't need to prove it.`,
          reference: "Assume k^3 + 2k is divisible by 3 for an arbitrary natural number k. Show (k+1)^3 + 2(k+1) is divisible by 3.",
          lookFor: "The k case (and only that case) is assumed, and the k+1 case is stated as the goal, with k+1 put in for every n.",
        },
      ],
    },
  },
  {
    key: "predicate_as_number",
    skills: ["Mathematical induction"],
    looksLike:
      "P(n) is defined as a quantity instead of a claim, such as P(n) = 2^n or P(n) = 1 + 2 + ... + n, or the work does arithmetic on P, such as P(k+1) = P(k) + (k+1).",
    notThis:
      "A full claim that contains an equation is correct ('P(n) is the statement that 1 + ... + n = n(n+1)/2'). Naming a sum or function something else, such as S(n), and doing arithmetic on that is fine.",
    lesson: {
      title: "P(n) is a statement, not a number",
      quick: {
        prompt: md`Which of these could be $P(n)$ in a proof by induction?`,
        choices: [
          { text: md`$P(n)$ is the statement "$1 + 2 + \cdots + n = \frac{n(n + 1)}{2}$"`, right: true, note: md`It makes a claim about $n$ that is either true or false.` },
          { text: md`$P(n) = 1 + 2 + \cdots + n$`, note: md`That's a number, such as 6 when $n = 3$. A number can't be true or false.` },
          { text: md`$P(n) = \frac{n(n + 1)}{2}$`, note: md`That's a number too. The claim is that this number equals the sum.` },
        ],
      },
      explanations: [
        paragraphs(
          md`It's easy to write $P(n) = 1 + 2 + \cdots + n$, because the sum is what the problem is about. But induction proves that $P(n)$ is **true**, and a sum isn't true or false. It's a number.`,
          md`$P(n)$ has to be a whole claim, with a verb in it: "the sum of the first $n$ positive integers **is** $\frac{n(n + 1)}{2}$."`,
          md`A quick test is to put "It's true that" in front. "It's true that $1 + 2 + 3$" doesn't make sense. "It's true that $1 + 2 + 3 = 6$" does.`,
        ),
        paragraphs(
          md`Treat $P$ as a yes-or-no question about $n$. Put in $n = 4$ and you should get an answer. "Is $2^4 > 4$?" has one: yes. "$2^4$" doesn't ask anything.`,
          md`This also tells you what you can't do with $P$. You can't write $P(k + 1) = P(k) + (k + 1)$, because you can't add a number to a yes or a no. If you want to do arithmetic on the sum, work with the sum itself, or give it its own name, such as $S(n)$.`,
        ),
      ],
      guided: {
        prompt: md`You're proving that $2^n > n$ for every natural number $n$. Let $P(n)$ be the statement ____`,
        choices: [
          { text: md`$2^n$`, note: md`That's a number. What does the theorem claim about it?` },
          { text: md`$2^n > n$`, right: true, note: md`For each $n$ you put in, this is either true or false.` },
          { text: md`$2^n - n$`, note: md`That's a number too. The claim is that this difference is positive.` },
        ],
      },
      alone: [
        {
          prompt: md`You're proving by induction that the sum of the first $n$ odd numbers is $n^2$, for every integer $n \ge 1$. Define $P(n)$, then write out what $P(3)$ says.`,
          reference: "P(n) is the statement 'the sum of the first n odd numbers is n^2' (1 + 3 + ... + (2n-1) = n^2). P(3) says 1 + 3 + 5 = 9.",
          lookFor: "P(n) is a full claim, not a sum or a number. P(3) is also a claim, such as '1 + 3 + 5 = 9' or 'the first 3 odd numbers add up to 9', not just the number 9.",
        },
        {
          prompt: md`You're proving by induction that $n^2 + n$ is even for every natural number $n$. Define $P(n)$, then write out what $P(5)$ says.`,
          reference: "P(n) is the statement 'n^2 + n is even'. P(5) says 5^2 + 5 = 30 is even.",
          lookFor: "P(n) is a full claim, not the expression n^2 + n. P(5) is also a claim ('30 is even'), not just the number 30.",
        },
      ],
    },
  },
  {
    key: "for_all_inside_predicate",
    skills: ["Mathematical induction"],
    looksLike:
      "The definition of P(n) has a quantifier over n itself, such as 'P(n): for all n, ...', so P(n) already claims the whole theorem.",
    notThis:
      "A quantifier over a different variable inside P(n) is fine, such as 'every set with n elements has 2^n subsets'. Writing 'we'll prove P(n) for all n' outside the definition is correct.",
    lesson: {
      title: md`Keeping "for every n" out of P(n)`,
      quick: {
        prompt: md`You want to prove that $2^n > n$ for every natural number $n$. Which definition of $P(n)$ works?`,
        choices: [
          { text: md`$P(n)$: for every natural number $n$, $2^n > n$`, note: md`This already says the whole theorem, so $P(3)$ wouldn't be about 3.` },
          { text: md`$P(n)$: there is a natural number $n$ with $2^n > n$`, note: md`This says that some number works. It says the same thing whatever $n$ you put in.` },
          { text: md`$P(n)$: $2^n > n$`, right: true, note: md`It's a claim about one $n$. Induction adds the "for every".` },
        ],
      },
      explanations: [
        paragraphs(
          md`The theorem says "for every $n$", so it feels natural to copy that into $P(n)$. But then $P(3)$ isn't about 3 at all. It says that the claim holds for every number.`,
          md`Let $P(n)$ be the claim for **one** $n$. Induction adds the "for every $n$" at the very end, once you have the base case and the inductive step.`,
          md`To test yours, put in a number. $P(3)$ should be a claim about 3 and nothing else.`,
        ),
        paragraphs(
          md`Look at what happens to your hypothesis. If $P(n)$ says "for every $n$, $2^n > n$", then assuming $P(k)$ assumes the claim for every number, including $k + 1$. The proof would be circular.`,
          md`If $P(n)$ is only "$2^n > n$", then assuming $P(k)$ gives you one fact, $2^k > k$, and there's still something to prove.`,
          md`Other things can have a "for every" inside $P(n)$, as in "every set with $n$ elements has $2^n$ subsets". Only $n$ itself can't.`,
        ),
      ],
      guided: {
        prompt: md`You're proving that every set with $n$ elements has $2^n$ subsets, for every natural number $n$. Let $P(n)$ be the statement ____`,
        choices: [
          { text: md`every set with $n$ elements has $2^n$ subsets`, right: true, note: md`"Every set" is fine here, because it isn't a "for every $n$".` },
          { text: md`for every $n$, every set with $n$ elements has $2^n$ subsets`, note: md`Put in $n = 3$: it would still talk about sets of every size. Leave the "for every $n$" to induction.` },
          { text: md`$2^n$`, note: md`That's a number, not a statement.` },
        ],
      },
      alone: [
        {
          prompt: md`You're proving that $n! \ge 2^{n - 1}$ for every integer $n \ge 1$. Define $P(n)$, then write out what $P(4)$ says.`,
          reference: "P(n) is the statement n! >= 2^(n-1). P(4) says 4! >= 2^3, which is 24 >= 8.",
          lookFor: "P(n) is a claim about one n with no 'for all n' or 'for every n' inside the definition. P(4) is only about 4.",
        },
        {
          prompt: md`In a group of $n$ people, everyone shakes hands once with everyone else. You're proving that there are $\frac{n(n - 1)}{2}$ handshakes, for every integer $n \ge 1$. Define $P(n)$, then write out what $P(5)$ says.`,
          reference: "P(n) is the statement 'in a group of n people where everyone shakes hands once with everyone else, there are n(n-1)/2 handshakes'. P(5) says a group of 5 people has 10 handshakes.",
          lookFor: "P(n) is a claim about one n with no 'for all n' or 'for every n' inside. 'Any group of n people' or 'every group of n people' is fine. P(5) is only about groups of 5.",
        },
      ],
    },
  },
  {
    key: "base_case_too_late",
    skills: ["Mathematical induction"],
    looksLike:
      "The base case isn't the smallest value the claim covers, such as checking n = 1 when the claim is for every natural number (which includes 0), so a case is never proved.",
    notThis:
      "Starting at 1 is correct when the claim is for n >= 1 or for positive integers. An extra base case that isn't needed is a matter of style, not this mistake.",
    lesson: {
      title: "Starting the base case at the first value",
      quick: {
        prompt: md`You're proving a claim for every integer $n \ge 4$. Which base case do you check?`,
        choices: [
          { text: md`$n = 0$`, note: md`The claim says nothing about 0, and it may even be false there.` },
          { text: md`$n = 4$`, right: true, note: md`4 is the first value the claim covers.` },
          { text: md`$n = 5$`, note: md`This never proves the claim for 4. Nothing later in the proof goes back to it.` },
        ],
      },
      explanations: [
        paragraphs(
          md`Many proofs start at $n = 1$, so it's easy to check 1 out of habit. But the base case has to be the **first** value the claim covers.`,
          md`Induction only moves forward. The inductive step carries the claim from each case to the next, and never back to a value before your starting point. If the claim is for every natural number and you start at 1, then 0 is never proved.`,
          md`So read the claim, find the smallest $n$ it allows, and start there. In CS103, the natural numbers start at 0.`,
        ),
        paragraphs(
          md`Think of a ladder. The inductive step says that from any rung you can reach the next one up. The base case says which rung you step onto first. You can reach everything above it, and nothing below it.`,
          bullets(
            md`"for every natural number $n$": start at 0`,
            md`"for every integer $n \ge 1$": start at 1`,
            md`"for every integer $n \ge 5$": start at 5`,
          ),
          md`The case for 0 can look too small to matter, such as a sum with no terms. That sum is 0, and it still needs checking.`,
        ),
      ],
      guided: {
        prompt: md`You're proving that $2^0 + 2^1 + \cdots + 2^n = 2^{n + 1} - 1$ for every natural number $n$. The base case to check is ____`,
        choices: [
          { text: md`$n = 0$, where it says $1 = 2 - 1$`, right: true, note: md`0 is the smallest natural number, so nothing is left out.` },
          { text: md`$n = 1$, where it says $1 + 2 = 4 - 1$`, note: md`That's true, but the claim also covers $n = 0$, and starting at 1 never proves it.` },
          { text: md`$n = k$, where it says $2^0 + \cdots + 2^k = 2^{k + 1} - 1$`, note: md`That's the inductive hypothesis. The base case is one specific number that you check directly.` },
        ],
      },
      alone: [
        {
          prompt: md`You're proving that $2^n > n^2$ for every integer $n \ge 5$. Which base case do you check? Do the check, and say why it starts there.`,
          reference: "n = 5: 2^5 = 32 and 5^2 = 25, and 32 > 25. It starts at 5 because that's the smallest value the claim covers.",
          lookFor: "The base case is n = 5, the check is right, and the reason is that 5 is the first value the claim covers.",
        },
        {
          prompt: md`You're proving that $4^n - 1$ is divisible by 3 for every natural number $n$. Which base case do you check? Do the check, and say why it starts there.`,
          reference: "n = 0: 4^0 - 1 = 0, and 0 is divisible by 3 because 0 = 3 * 0. It starts at 0 because that's the smallest natural number.",
          lookFor: "The base case is n = 0 (not 1), the check is right, and the reason is that 0 is the first natural number.",
        },
      ],
    },
  },
  {
    key: "for_all_assume_or_prove",
    skills: ["Universal and existential claims", "Direct proof", "Functions", "Binary relations", "Proving set relationships"],
    looksLike:
      "A universal claim is 'proved' by checking particular examples or without ever picking an arbitrary object. Or a universal statement that was given is treated like a goal, by introducing new arbitrary objects for it instead of applying it to an object already in the proof.",
    notThis:
      "One counterexample does disprove a universal claim, and one example does prove a 'there exists' claim. Picking an arbitrary object to prove a universal claim is correct.",
    lesson: {
      title: md`Proving a "for all" and using one`,
      quick: {
        prompt: md`You need to **prove** that every $x \in A$ is even. How does the proof start?`,
        choices: [
          { text: md`Pick any $x \in A$, and show that it's even.`, right: true, note: md`Nothing special is known about $x$, so the argument works for all of them.` },
          { text: md`Pick a few elements of $A$, and check that they're even.`, note: md`That only covers the ones you picked. Another one could be odd.` },
          { text: md`Assume that every $x \in A$ is even, and see what follows.`, note: md`That assumes the claim you need to prove.` },
        ],
      },
      explanations: [
        paragraphs(
          md`A "for all" works in opposite ways depending on whether you're proving it or were given it, so the two are easy to mix up.`,
          bullets(
            md`**Proving one:** bring in a new object, "Pick any $x \in A$", and show the claim for it. You don't get to choose a convenient $x$.`,
            md`**Using one you were given:** don't bring in anything new. Wait until the proof already has some $x \in A$, then apply the statement to that $x$.`,
          ),
          md`Examples never prove a "for all". They only show that the claim holds for those examples.`,
        ),
        paragraphs(
          md`Think of a "for all" as a machine.`,
          md`If you're **given** "every $x \in A$ is even", you have a working machine. Put in an element of $A$, and out comes the fact that it's even. It does nothing until you have something to put in.`,
          md`If you have to **prove** it, you're building the machine. It has to work for whatever anyone puts in. So you test it on an $x$ you know nothing about, except that $x \in A$.`,
        ),
      ],
      guided: {
        prompt: paragraphs(
          md`Let $A$, $B$ and $C$ be sets. You're given that every element of $A$ is in $B$. You want to prove that every element of $A \cap C$ is in $B$.`,
          md`The proof starts: ____`,
        ),
        choices: [
          { text: md`Pick any $x \in A$.`, note: md`That starts from the fact you were given. The claim you're proving is about elements of $A \cap C$.` },
          { text: md`Let $A = \{1\}$, $B = \{1, 2\}$ and $C = \{1, 3\}$.`, note: md`That's an example. It can only show that the claim holds for these three sets.` },
          { text: md`Pick any $x \in A \cap C$.`, right: true, note: md`Now you have an $x$ that's in $A$, so you can apply the fact you were given to it.` },
        ],
      },
      alone: [
        {
          prompt: md`You're given that every multiple of 6 is a multiple of 3. You want to prove that every multiple of 12 is a multiple of 3. Write the first sentence of the proof. Then say where you use the fact you were given, and what you apply it to.`,
          reference: "Pick any multiple of 12, call it n. Since n = 12m = 6(2m), n is a multiple of 6. Apply the given fact to n to get that n is a multiple of 3.",
          lookFor: "An arbitrary multiple of 12 is introduced (not a multiple of 6, and not a specific number), and the given fact is applied to that same number.",
        },
        {
          prompt: md`Let $f : \mathbb{N} \to \mathbb{N}$ be a function, and suppose that $f(n) \ge n$ for every $n \in \mathbb{N}$. You want to prove that $f(f(n)) \ge n$ for every $n \in \mathbb{N}$. Write the first sentence of the proof. Then say how you use what you were given, and what you apply it to.`,
          reference: "Pick any n in N. Apply the given fact to n to get f(n) >= n, and to f(n) to get f(f(n)) >= f(n). Together, f(f(n)) >= n.",
          lookFor: "An arbitrary n is introduced, and the given fact is applied to objects already in the proof: to f(n), and to n. No specific numbers, and no new arbitrary object introduced just for the given fact.",
        },
      ],
    },
  },
  {
    key: "proof_shape",
    skills: ["Functions", "Binary relations", "Reading definitions"],
    looksLike:
      "The opening of the proof doesn't match the definition of what's being shown, such as starting a surjectivity proof with two inputs, starting an injectivity proof by picking an output, or proving symmetry from a single element.",
    notThis:
      "Injectivity can be shown by assuming f(x1) = f(x2) and getting x1 = x2, or by assuming x1 != x2 and getting f(x1) != f(x2). Both are correct.",
    lesson: {
      title: "Letting the definition start the proof",
      quick: {
        prompt: md`You need to prove that $f : A \to B$ is **surjective**. How does the proof start?`,
        choices: [
          { text: md`Pick any $x_1, x_2 \in A$ where $f(x_1) = f(x_2)$.`, note: md`That's how an injectivity proof starts. It shows that no two inputs share an output.` },
          { text: md`Pick any $a \in A$, and find $f(a)$.`, note: md`Every function sends each $a$ somewhere. The question is whether every $b$ gets hit.` },
          { text: md`Pick any $b \in B$, and look for an $a \in A$ where $f(a) = b$.`, right: true, note: md`That's the definition, turned into a first step.` },
        ],
      },
      explanations: [
        paragraphs(
          md`Injective and surjective proofs look alike, so it's easy to start one with the other's first line. Let the definition tell you how to start.`,
          bullets(
            md`**Surjective:** for every $b \in B$ there's an $a \in A$ where $f(a) = b$. So pick any $b$, then find an $a$.`,
            md`**Injective:** for all $x_1, x_2 \in A$, if $f(x_1) = f(x_2)$ then $x_1 = x_2$. So pick two inputs, assume that their outputs are equal, and show that the inputs are equal.`,
          ),
        ),
        paragraphs(
          md`Before you write anything, copy down the definition you're proving. Mark what you're **given** and what you **owe**.`,
          md`Every "for all" and every "if" gives you something. Every "there is" and every "then" is something you owe.`,
          md`For surjective, you're given a $b \in B$, and you owe an $a$ that maps to it. For injective, you're given two inputs with the same output, and you owe that they're equal. Your first sentence introduces what you're given. Your last one delivers what you owe.`,
        ),
      ],
      guided: {
        prompt: paragraphs(
          md`A relation $R$ on a set $A$ is **symmetric** when, for all $a, b \in A$, if $aRb$ then $bRa$.`,
          md`A proof that $R$ is symmetric starts: ____`,
        ),
        choices: [
          { text: md`Pick any $a \in A$. We'll show that $aRa$.`, note: md`That's reflexive. What does the definition above give you?` },
          { text: md`Pick any $a, b \in A$ where $aRb$. We'll show that $bRa$.`, right: true, note: md`"For all" and "if" are what you're given, and "then" is what you owe.` },
          { text: md`Pick any $a, b, c \in A$ where $aRb$ and $bRc$. We'll show that $aRc$.`, note: md`That's transitive. The definition above only has two elements.` },
        ],
      },
      alone: [
        {
          prompt: md`Let $f : \mathbb{Z} \to \mathbb{Z}$ be $f(n) = n + 7$. Write the first sentence of a proof that $f$ is surjective, then say what you have to find.`,
          reference: "Pick any b in Z. We have to find an integer a where f(a) = b (a = b - 7 works).",
          lookFor: "An arbitrary element of the codomain is picked, and what's owed is an input that maps to it. Naming a = b - 7 is welcome but not needed.",
        },
        {
          prompt: md`Let $g : \mathbb{N} \to \mathbb{N}$ be $g(n) = 3n + 1$. Write the first sentence of a proof that $g$ is injective, then say what you have to show.`,
          reference: "Pick any n1, n2 in N where g(n1) = g(n2). We have to show n1 = n2. (Or: assume n1 != n2 and show g(n1) != g(n2).)",
          lookFor: "Two arbitrary inputs with equal outputs are introduced, and what's owed is that the inputs are equal. The contrapositive version is also correct.",
        },
      ],
    },
  },
  {
    key: "quantifier_not_flipped",
    skills: ["First-order logic", "Universal and existential claims", "Proof by contradiction", "Proof by contrapositive"],
    looksLike:
      "A quantified statement is negated without switching the quantifier, such as 'for all x, P(x)' becoming 'for all x, not P(x)', or an inner quantifier is left as it was.",
    notThis:
      "Leaving the negation in front of the quantifier is correct if the task allows it. So is renaming variables.",
    lesson: {
      title: md`Negating "for all" and "there is"`,
      quick: {
        prompt: md`What is the negation of "every student passed"?`,
        choices: [
          { text: "No student passed.", note: "This goes too far. The original is already false if one student didn't pass." },
          { text: "At least one student didn't pass.", right: true, note: "One student who didn't pass is all it takes to make the original false." },
          { text: "At least one student passed.", note: "This can be true at the same time as the original, so it isn't the negation." },
        ],
      },
      explanations: [
        paragraphs(
          md`"No student passed" sounds like the opposite of "every student passed", but it says too much. A negation only has to make the original false, and one student who didn't pass is enough.`,
          md`So when "not" moves past a quantifier, the quantifier flips and the "not" carries on inside:`,
          bullets(
            md`$\neg \forall x.\, P(x)$ becomes $\exists x.\, \neg P(x)$`,
            md`$\neg \exists x.\, P(x)$ becomes $\forall x.\, \neg P(x)$`,
          ),
          md`With several quantifiers, go one at a time from left to right. Every one flips.`,
        ),
        paragraphs(
          md`Imagine someone claims "for every $x$ there's a $y$ where $x < y$". What would prove them wrong? One bad $x$. And what makes it bad? No $y$ works for it, so **every** $y$ has $x \ge y$.`,
          md`That's the negation: $\exists x.\, \forall y.\, x \ge y$. The "for every" became a "there is", the "there is" became a "for every", and only the last part was negated.`,
          md`To check yours, put the two statements side by side. Exactly one of them should be true.`,
        ),
      ],
      guided: {
        prompt: md`The negation of $\forall x.\, \exists y.\, x + y = 0$ is ____`,
        choices: [
          { text: md`$\exists x.\, \forall y.\, x + y \ne 0$`, right: true, note: md`Both quantifiers flipped, and only the last part was negated.` },
          { text: md`$\forall x.\, \exists y.\, x + y \ne 0$`, note: md`Only the last part changed. The "not" has to pass both quantifiers to get there, and each one flips.` },
          { text: md`$\exists x.\, \exists y.\, x + y \ne 0$`, note: md`The first quantifier flipped, but the second one didn't.` },
        ],
      },
      alone: [
        {
          prompt: md`Negate this statement: "There is a number $m$ where every $x \in S$ has $x \le m$." Don't start with "it isn't true that". Words or symbols are both fine.`,
          reference: "For every number m, there is an x in S where x > m.",
          lookFor: "'There is' became 'for every', 'every' became 'there is', and the last part became x > m.",
        },
        {
          prompt: md`Negate this statement: "Every city has a street with no trees." Don't start with "it isn't true that".`,
          reference: "There is a city where every street has at least one tree.",
          lookFor: "'Every city' became 'some city', 'has a street' became 'every street', and 'no trees' became 'at least one tree'.",
        },
      ],
    },
  },
  {
    key: "proves_reverse",
    skills: ["Propositional logic", "Direct proof", "Proof by contrapositive"],
    looksLike:
      "To prove 'if P then Q', the work assumes Q and works toward P. Or it uses 'if Q then P' as though it followed from 'if P then Q'. Or it writes the converse or the inverse when it means the contrapositive.",
    notThis:
      "Assuming not Q and proving not P is the contrapositive, which is correct. Proving both directions of an 'if and only if' is correct.",
    lesson: {
      title: "An if-then and its reverse",
      quick: {
        prompt: md`You're writing a direct proof of this: if $n$ is a multiple of 10, then $n$ is even. What do you assume?`,
        choices: [
          { text: md`$n$ is a multiple of 10`, right: true, note: md`You assume the "if" part and end at the "then" part.` },
          { text: md`$n$ is even`, note: md`This would prove the reverse, and the reverse is false: 4 is even but isn't a multiple of 10.` },
          { text: md`$n$ is a multiple of 10 and $n$ is even`, note: md`The "then" part is what you have to show, so it can't be assumed.` },
        ],
      },
      explanations: [
        paragraphs(
          md`When you know where a proof should end, it's easy to start there and work back. But "if $P$ then $Q$" and "if $Q$ then $P$" are different claims, and one can be true while the other is false.`,
          md`"If it's a square, then it's a rectangle" is true. The reverse isn't, because plenty of rectangles aren't squares.`,
          md`To prove "if $P$ then $Q$" directly, assume $P$ and end at $Q$. Then check your first and last lines: the "if" part goes at the top, and the "then" part at the bottom.`,
        ),
        paragraphs(
          md`Read "if $P$ then $Q$" as a promise: whenever $P$ happens, so does $Q$. It says nothing about what happens when you start from $Q$.`,
          md`You can rearrange it in three ways, and only one means the same thing:`,
          bullets(
            md`if $Q$ then $P$ (the converse): a different claim`,
            md`if not $P$ then not $Q$ (the inverse): a different claim`,
            md`if not $Q$ then not $P$ (the contrapositive): **the same claim**`,
          ),
          md`So there are two good ways to start: assume $P$, or assume not $Q$.`,
        ),
      ],
      guided: {
        prompt: md`The contrapositive of "if $n^2$ is odd, then $n$ is odd" is: ____`,
        choices: [
          { text: md`if $n$ is odd, then $n^2$ is odd`, note: md`That's the converse. The two parts were swapped, but not negated.` },
          { text: md`if $n^2$ is even, then $n$ is even`, note: md`That's the inverse. Both parts were negated, but not swapped.` },
          { text: md`if $n$ is even, then $n^2$ is even`, right: true, note: md`Both parts were swapped and negated, so it means the same as the original.` },
        ],
      },
      alone: [
        {
          prompt: md`You need to prove this: if $n$ is a multiple of 6, then $n$ is even. Write what a direct proof assumes and what it has to show. Then write the reverse claim, and say whether it's true.`,
          reference: "Assume n is a multiple of 6. Show n is even. The reverse is 'if n is even, then n is a multiple of 6', which is false: 4 is even but isn't a multiple of 6.",
          lookFor: "The assumption and the goal are the right way around, the reverse is stated correctly, and it's called false.",
        },
        {
          prompt: md`Let $A$, $B$ and $C$ be sets. You need to prove this: if $A \subseteq B$, then $A \cap C \subseteq B$. Write what a direct proof assumes and what it has to show. Then write the contrapositive.`,
          reference: "Assume A is a subset of B. Show A intersect C is a subset of B. Contrapositive: if A intersect C is not a subset of B, then A is not a subset of B.",
          lookFor: "The assumption and the goal are the right way around, and the contrapositive is both swapped and negated.",
        },
      ],
    },
  },
  {
    key: "partial_negation",
    skills: ["Proof by contradiction", "Proof by contrapositive", "Propositional logic"],
    looksLike:
      "Only part of a statement is negated, often when starting a proof by contradiction or a contrapositive: 'if P then Q' becomes 'if P then not Q', or an 'and' stays an 'and' where it should become an 'or'.",
    notThis: "The negation of 'if P then Q' is 'P and not Q', so assuming P and not Q for a contradiction is correct.",
    lesson: {
      title: "Negating the whole statement",
      quick: {
        prompt: md`You're proving "for every integer $n$, if $n^2$ is even then $n$ is even" by contradiction. What do you assume?`,
        choices: [
          { text: md`If $n^2$ is even, then $n$ is odd.`, note: md`This is still an if-then. Ask what it would take for the original to fail.` },
          { text: md`There's an integer $n$ where $n^2$ is even and $n$ is odd.`, right: true, note: md`That's exactly what it would take for the original to be false.` },
          { text: md`There's an integer $n$ where $n^2$ is odd and $n$ is odd.`, note: md`This breaks nothing. The original only promises something when $n^2$ is even.` },
        ],
      },
      explanations: [
        paragraphs(
          md`It's tempting to negate "if $P$ then $Q$" by changing only the end, to "if $P$ then not $Q$". But that's another promise, not the failure of the first one.`,
          md`Ask what would break the promise. "If it rains, I'll bring an umbrella" is broken in exactly one way: it rains, **and** I don't bring one.`,
          md`So the negation is "$P$ and not $Q$". The "if" part stays true, the "then" part is false, and the if-then turns into an "and".`,
        ),
        paragraphs(
          md`Negate **all** of the statement, then move the "not" inward one piece at a time:`,
          bullets(
            md`not ($P$ and $Q$) becomes (not $P$) **or** (not $Q$)`,
            md`not ($P$ or $Q$) becomes (not $P$) **and** (not $Q$)`,
            md`not (if $P$ then $Q$) becomes $P$ **and** (not $Q$)`,
          ),
          md`The connective changes every time. If yours still has the original one, some part hasn't been negated.`,
          md`Then test it: could both statements be true at once? If so, it isn't the negation.`,
        ),
      ],
      guided: {
        prompt: md`The negation of "$x > 0$ and $y > 0$" is ____`,
        choices: [
          { text: md`$x \le 0$ and $y \le 0$`, note: md`Try $x = 5$ and $y = -1$. The original is false, but so is this.` },
          { text: md`$x \le 0$ and $y > 0$`, note: md`That's only one of the ways for the original to be false.` },
          { text: md`$x \le 0$ or $y \le 0$`, right: true, note: md`The original fails as soon as either part does, so the "and" becomes an "or".` },
        ],
      },
      alone: [
        {
          prompt: md`You're proving this by contradiction: for all integers $a$ and $b$, if $ab$ is odd, then $a$ is odd and $b$ is odd. Write what you assume at the start.`,
          reference: "Assume there are integers a and b where ab is odd, and a is even or b is even.",
          lookFor: "'ab is odd' is kept as true, and the end is 'a is even or b is even' ('at least one is even'), not 'and'.",
        },
        {
          prompt: md`You're proving this by contradiction: for all real numbers $x$ and $y$, if $x$ is rational and $y$ is irrational, then $x + y$ is irrational. Write what you assume at the start.`,
          reference: "Assume there are real numbers x and y where x is rational, y is irrational, and x + y is rational.",
          lookFor: "Both conditions are kept as true (x rational, y irrational), only 'x + y is irrational' is negated, and it's no longer an if-then.",
        },
      ],
    },
  },
  {
    key: "one_inclusion",
    skills: ["Proving set relationships", "Set notation"],
    looksLike: "Two sets are claimed to be equal after showing only that one is a subset of the other.",
    notThis:
      "A chain of 'if and only if' steps covers both directions. If this step only asks for one direction, or for a subset instead of an equality, showing one is correct.",
    lesson: {
      title: "Both directions of a set equality",
      quick: {
        prompt: md`To prove that $A = B$, what do you have to show?`,
        choices: [
          { text: md`Every element of $A$ is in $B$.`, note: md`That shows $A \subseteq B$. $B$ could still have extra elements.` },
          { text: md`$A$ and $B$ have the same number of elements.`, note: md`$\{1, 2\}$ and $\{3, 4\}$ do too, and they aren't equal.` },
          { text: md`Every element of $A$ is in $B$, and every element of $B$ is in $A$.`, right: true, note: md`Neither set can have an element that the other one lacks.` },
        ],
      },
      explanations: [
        paragraphs(
          md`After you show that every element of $A$ is in $B$, the proof can feel finished, because everything matched up. But that only shows $A \subseteq B$. $B$ might have extra elements that you never looked at.`,
          md`For example, every element of $\{1, 2\}$ is in $\{1, 2, 3\}$, but the sets aren't equal.`,
          md`So a proof that $A = B$ has two parts:`,
          bullets(md`Pick any $x \in A$, and show that $x \in B$.`, md`Pick any $x \in B$, and show that $x \in A$.`),
        ),
        paragraphs(
          md`Think of two guest lists. Checking that everyone on the first list is also on the second doesn't make them the same, because the second could have more names. You also have to go down the second list and check each name against the first.`,
          md`In a proof, each check gets its own paragraph and its own new $x$. Start the second with "Now pick any $x \in B$", so it's clear that you've changed direction. The second direction often uses different facts, so skipping it can hide a real gap.`,
        ),
      ],
      guided: {
        prompt: paragraphs(
          md`You're proving that $A \cap (A \cup B) = A$. You've shown that every $x \in A \cap (A \cup B)$ is in $A$.`,
          md`What's left is to ____`,
        ),
        choices: [
          { text: md`pick any $x \in A$, and show that $x \in A \cap (A \cup B)$`, right: true, note: md`That's the other direction, from the right side back to the left.` },
          { text: md`write that the two sets are equal`, note: md`So far you've only shown that the left side is a subset of $A$.` },
          { text: md`pick any $x \in B$, and show that $x \in A$`, note: md`$B$ isn't one of the two sets you're comparing, and this isn't true in general.` },
        ],
      },
      alone: [
        {
          prompt: md`You're proving that $A \cup (A \cap B) = A$. Write the two things you have to show, and how each one starts. You don't need to finish either.`,
          reference: "1. Pick any x in A union (A intersect B), and show x is in A. 2. Pick any x in A, and show x is in A union (A intersect B).",
          lookFor: "Both directions are there, and each starts by picking an element of the correct set.",
        },
        {
          prompt: md`A classmate proves that $A \setminus (A \setminus B) = A \cap B$ by picking any $x \in A \cap B$ and showing that $x \in A \setminus (A \setminus B)$. What's missing, and how would that part start?`,
          reference: "The other direction is missing: pick any x in A \\ (A \\ B), and show x is in A intersect B.",
          lookFor: "It says the other direction is missing, and that part starts by picking an element of A \\ (A \\ B) and aims for A intersect B.",
        },
      ],
    },
  },
];

const byKey = new Map(MISTAKES.map((m) => [m.key, m]));

export const mistakeByKey = (key: string | null | undefined) => (key ? (byKey.get(key) ?? null) : null);

const plain = (name: string) => name.trim().toLowerCase();

/**
 * The mistakes worth looking for in a question that uses these skills. A short
 * list that fits the topic makes the AI's pick more reliable than the whole one.
 */
export function mistakesFor(skillNames: string[]) {
  const used = new Set(skillNames.map(plain));
  return MISTAKES.filter((m) => m.skills.some((s) => used.has(plain(s))));
}
