import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";

/**
 * Finds an exam's questions with plain code, no AI. It reads the PDF's text
 * layer and looks for numbered headings like "Problem Two: Induction (10 Points)"
 * or "3. (8 pts)". The extractor then sends the AI only the pages of a few
 * questions at a time instead of the whole file.
 *
 * Returns null when the file has no usable text (a scan or photo) or no clear
 * numbering, and the caller falls back to sending the whole file.
 */

/** One numbered question the code found, with the pages it's on (counted from 0). */
export type FoundQuestion = {
  number: number;
  /** A short title from the heading, such as "Induction", if it had one. */
  title: string | null;
  points: number | null;
  /** The question's pages, plus any pages of a separate solutions section. */
  pages: number[];
};

export type Heading = { number: number; title: string | null; points: number | null };

const WORD_NUMBERS = [
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
];
const NUMBER = `(\\d{1,2}|${WORD_NUMBERS.join("|")})`;
const NAMED = new RegExp(`^\\s*(?:problem|question|exercise)\\s*(?:#\\s*)?${NUMBER}\\b\\s*[.:)\\-–—]?\\s*(.*)$`, "i");
const BARE = new RegExp(`^\\s*(?:Q\\s*)?(\\d{1,2})\\s*[.)]\\s+(.*)$`);
const POINTS = /\(?\s*(\d+(?:\.\d+)?)\s*(?:points?|pts?\.?|marks?)\s*\)?/i;

/** Reads one line as a question heading, or returns null. Bare "3." lines count only when they give points. */
export function parseHeading(line: string): Heading | null {
  let number: number;
  let rest: string;
  const named = NAMED.exec(line);
  if (named) {
    const n = named[1]!.toLowerCase();
    number = /^\d+$/.test(n) ? Number(n) : WORD_NUMBERS.indexOf(n) + 1;
    rest = named[2]!;
  } else {
    const bare = BARE.exec(line);
    if (!bare || !POINTS.test(bare[2]!)) return null;
    number = Number(bare[1]);
    rest = bare[2]!;
  }
  if (number < 1) return null;
  const pointsMatch = POINTS.exec(rest);
  const points = pointsMatch ? Number(pointsMatch[1]) : null;
  const title = rest
    .replace(POINTS, "")
    .replace(/^[\s.:)\-–—]+|[\s.:(\-–—]+$/g, "")
    .trim();
  // A long "title" is really the question text running on from a bare number.
  return { number, points, title: title && title.length <= 60 && named ? title : null };
}

type Hit = Heading & { page: number; line: number };

/**
 * Finds the questions from each page's text. Headings must count up 1, 2, 3...
 * A count that starts again at 1 begins a new pass: a points table on the
 * cover is dropped, and a later solutions section is added to each question.
 */
export function findInPages(pages: string[]): FoundQuestion[] | null {
  // A scan or photo has no text layer. (Exams often have blank pages for
  // answers, so this checks the whole file, not each page.)
  const chars = pages.reduce((n, p) => n + p.replace(/\s/g, "").length, 0);
  if (chars < 300) return null;

  const passes: Hit[][] = [];
  let current: Hit[] = [];
  pages.forEach((text, page) => {
    text.split("\n").forEach((raw, line) => {
      const heading = parseHeading(raw);
      if (!heading) return;
      if (heading.number === current.length + 1) current.push({ ...heading, page, line });
      else if (heading.number === 1 && current.length >= 2) {
        passes.push(current);
        current = [{ ...heading, page, line }];
      }
    });
  });
  passes.push(current);

  // A pass with every heading on one page is a points table or contents list,
  // unless it's the only pass (a one-page quiz).
  const real = passes.filter((p) => p.length >= 2 && (new Set(p.map((h) => h.page)).size > 1 || passes.length === 1));
  const main = real[0];
  if (!main) return null;
  const extra = real.slice(1).filter((p) => p.length <= main.length);

  const pagesOf = (pass: Hit[], i: number, endPage: number) => {
    const start = pass[i]!.page;
    const next = pass[i + 1];
    // Include the next question's first page when this question runs onto it.
    const last = next ? (next.line > 0 ? next.page : next.page - 1) : endPage;
    const list: number[] = [];
    for (let p = start; p <= Math.max(start, last); p++) list.push(p);
    return list;
  };
  const mainEnd = (extra[0]?.[0]?.page ?? pages.length) - 1;
  return main.map((h, i) => {
    const all = new Set(pagesOf(main, i, mainEnd));
    extra.forEach((pass, k) => {
      const end = (extra[k + 1]?.[0]?.page ?? pages.length) - 1;
      if (pass[i]) for (const p of pagesOf(pass, i, end)) all.add(p);
    });
    return { number: h.number, title: h.title, points: h.points, pages: [...all].sort((a, b) => a - b) };
  });
}

/** Reads a PDF's text page by page and finds its questions. Null when that doesn't work. */
export async function findQuestions(bytes: Uint8Array): Promise<FoundQuestion[] | null> {
  try {
    // pdf.js may take ownership of the buffer it's given, so pass a copy.
    const pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
    const { text } = await extractText(pdf, { mergePages: false });
    return findInPages(text);
  } catch {
    return null; // a damaged or encrypted PDF goes to the AI whole
  }
}

/** Splits questions into groups small enough for one quick AI call each. */
export function batches(found: FoundQuestion[], { maxQuestions = 4, maxPages = 8 } = {}): FoundQuestion[][] {
  const groups: FoundQuestion[][] = [];
  let group: FoundQuestion[] = [];
  const pageCount = (g: FoundQuestion[]) => new Set(g.flatMap((q) => q.pages)).size;
  for (const q of found) {
    if (group.length && (group.length >= maxQuestions || pageCount([...group, q]) > maxPages)) {
      groups.push(group);
      group = [];
    }
    group.push(q);
  }
  if (group.length) groups.push(group);
  return groups;
}

/** Makes a smaller PDF holding only the given pages (counted from 0). */
export async function cutPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const copied = await out.copyPages(source, pages);
  for (const page of copied) out.addPage(page);
  return out.save();
}
