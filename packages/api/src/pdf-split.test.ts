import { describe, expect, test } from "bun:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { Ask, AskRequest } from "./ai/provider";
import { extractorOn, type ExtractedExam } from "./extract";
import { batches, findInPages, findQuestions, parseHeading } from "./pdf-split";

/** Makes a real PDF with one page per list of lines. */
async function makePdf(pages: string[][]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    lines.forEach((text, i) => page.drawText(text, { x: 72, y: 720 - i * 24, size: 12, font }));
  }
  return doc.save();
}

const filler = "Show your work. Explain each step of your reasoning clearly and completely.";

describe("reading question headings", () => {
  test("understands the common styles", () => {
    expect(parseHeading("Problem Two: Induction (10 Points)")).toEqual({ number: 2, title: "Induction", points: 10 });
    expect(parseHeading("Question 3 (8 pts)")).toEqual({ number: 3, title: null, points: 8 });
    expect(parseHeading("Problem 4")).toEqual({ number: 4, title: null, points: null });
    expect(parseHeading("5. (6 points) Prove that every tree with n nodes has n - 1 edges.")).toMatchObject({
      number: 5,
      points: 6,
    });
  });

  test("ignores ordinary numbered lines", () => {
    expect(parseHeading("1. Let n be a natural number.")).toBeNull();
    expect(parseHeading("In Problem 2 you showed that")).toBeNull();
  });
});

describe("finding questions in page text", () => {
  const page = (...lines: string[]) => [...lines, filler, filler].join("\n");

  test("finds numbered questions and the pages they span", () => {
    const found = findInPages([
      page("CS103 Midterm", "Name:"),
      page("Problem One: Sets (12 Points)", "Prove it."),
      page("more of problem one", "Problem Two: Induction (10 Points)"),
      page("Problem Three (8 Points)"),
    ]);
    expect(found).toEqual([
      { number: 1, title: "Sets", points: 12, pages: [1, 2] },
      { number: 2, title: "Induction", points: 10, pages: [2] },
      { number: 3, title: null, points: 8, pages: [3] },
    ]);
  });

  test("drops a points table on the cover and adds a solutions section", () => {
    const found = findInPages([
      page("Problem 1 12", "Problem 2 10"),
      page("Problem 1 (12 points)", "Prove it."),
      page("Problem 2 (10 points)", "Prove that too."),
      page("Solutions", "Problem 1", "Here is why."),
      page("Problem 2", "And this."),
    ]);
    expect(found?.map((q) => q.pages)).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  test("gives up on scans and unnumbered documents", () => {
    expect(findInPages(["", " "])).toBeNull();
    expect(findInPages([page("Some notes"), page("More notes")])).toBeNull();
    expect(findInPages([page("Problem 1 (5 points)"), page("Problem 3 (5 points)")])).toBeNull();
  });

  test("groups questions into small batches", () => {
    const q = (number: number, pages: number[]) => ({ number, title: null, points: null, pages });
    const found = [q(1, [0]), q(2, [1]), q(3, [1]), q(4, [2]), q(5, [3])];
    expect(batches(found, { maxQuestions: 2 }).map((b) => b.map((x) => x.number))).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches(found, { maxPages: 2 }).map((b) => b.map((x) => x.number))).toEqual([[1, 2, 3], [4, 5]]);
  });
});

describe("splitting a real PDF in batches", () => {
  const question = (label: string) => ({
    label,
    prompt: `Question ${label}`,
    points: null,
    topic: null,
    steps: [{ outline: "Do it", work: "Done", skills: ["Induction"] }],
    decoys: [],
    exactAnswer: { kind: "none" as const, key: "" },
  });

  test("sends each batch only its pages and keeps only its questions", async () => {
    const pages = Array.from({ length: 6 }, (_, i) => [`Problem ${i + 1}: Topic ${i + 1} (${i + 2} points)`, filler, filler]);
    const pdf = await makePdf(pages);
    expect((await findQuestions(pdf))?.length).toBe(6);

    const requests: AskRequest<any>[] = [];
    const ask = (async (request: AskRequest<any>) => {
      requests.push(request);
      // The AI answers with the batch's questions, a stray one, and a new skill.
      const numbers = [...(request.parts[1] as { text: string }).text.matchAll(/^- Question (\d+)/gm)].map((m) => m[1]!);
      return {
        questions: [...numbers.map((n) => question(n)), question("Problem 99")],
        newSkills: [{ name: `Skill ${requests.length}`, description: "", layer: 1, unit: "", requires: [] }],
      } satisfies ExtractedExam;
    }) as Ask;

    const saved: ExtractedExam[] = [];
    const input = { file: { bytes: pdf, contentType: "application/pdf" }, kind: "exam", courseName: "CS103", existingSkills: [] };
    await extractorOn(ask).extract({ ...input, skipNumbers: [1] }, async (part) => void saved.push(part));

    // Question 1 was done before; 2 to 6 go in two batches of their own pages.
    expect(saved.map((p) => p.questions.map((q) => q.label))).toEqual([["2", "3", "4", "5"], ["6"]]);
    const pageCounts = await Promise.all(
      requests.map(async (r) => (await PDFDocument.load((r.parts[0] as any).file.bytes)).getPageCount()),
    );
    expect(pageCounts).toEqual([4, 1]);
    // Points and topics come from the headings; the next batch hears about new skills.
    expect(saved[0]!.questions[0]).toMatchObject({ points: 3, topic: "Topic 2" });
    expect((requests[1]!.parts[1] as { text: string }).text).toContain("Skill 1");
  });
});
