# Architecture

Fortsite is a small web app: a React site in the browser, one API function on AWS Lambda, a Postgres database at Neon, a private S3 bucket for files, Clerk for sign-in, and an AI for reading exams: Google's Gemini on its free tier for now, Claude once there's a paid key. Everything the browser does goes through the API, which is where the privacy rules are enforced.

```mermaid
flowchart LR
  Browser["Browser<br/>React site on CloudFront"]
  Clerk["Clerk<br/>sign-in, names, emails"]
  API["API<br/>Hono on AWS Lambda"]
  DB[("Neon Postgres<br/>users, documents, question bank")]
  S3[("S3 bucket<br/>uploaded files")]
  AI["Gemini (free) or Claude<br/>splits exams, checks work, gives hints"]

  Browser -- "sign in" --> Clerk
  Browser -- "requests + sign-in token" --> API
  API -- "checks token" --> Clerk
  API --> DB
  API --> S3
  API -- "exam file + skill names,<br/>question + solution + student's work" --> AI
  Browser -. "5-minute file link" .-> S3
```

The browser never talks to the database or the AI directly. The only direct trip to S3 is opening a file, through a signed link the API hands out that expires after 5 minutes.

## Pieces

| Piece | Tool | Where | Code |
| --- | --- | --- | --- |
| Website | React, Vite, Tailwind, shadcn/ui | CloudFront (static files) | `packages/frontend` |
| API | Hono on Node 22 | AWS Lambda, us-east-2 | `packages/api/src/app.ts`, `routes/`, `practice/` |
| Sign-in | Clerk | Clerk's servers | `packages/api/src/auth.ts`, `src/lib/auth.tsx` in the frontend |
| Database | Postgres via Drizzle ORM | Neon, us-east-2 | `packages/api/src/db/` |
| File storage | S3 (private bucket) | AWS, us-east-2 | `packages/api/src/storage.ts`, `infra/storage.ts` |
| AI | Gemini 3.8 Flash (free tier) now; Claude Opus 5.5 when `AnthropicApiKey` is set | Google / Anthropic | `packages/api/src/ai.ts` (used by `extract.ts` and `tutor.ts`) |
| Exact answer checks | Plain code, no AI | Inside the API | `packages/api/src/automata.ts` |
| Notation symbols | Plain pattern matching, no AI | Inside the API | `packages/api/src/symbols.ts` |
| Mastery and review scheduling | Knowledge tracing and ts-fsrs, plain code, no AI | Inside the API | `packages/api/src/learning/` (`mastery.ts`, `recommendations.ts`, `sessions.ts`) |
| Study modes | Plain code over the course plan; the AI only reads syllabi and rubrics | Inside the API | `packages/api/src/learning/` (`scheduling.ts`, `course-plan.ts`), `course-docs.ts` |
| Engagement (readiness, feedback, reminders) | Plain code over mastery and attempt history, no AI | Inside the API; calendar file made in the browser | `packages/api/src/learning/` (`engagement.ts`, `history.ts`) |
| Drag and drop | dnd-kit (works with touch and keyboard) | Browser | `packages/frontend/src/features/practice/outline-stage.tsx` |
| Infrastructure | SST v3 | your AWS account | `sst.config.ts`, `infra/` |

Locally, the same API runs with an embedded Postgres (PGlite) and saves files to a folder, so only Clerk and the AI need the internet. With `bun run dev:offline`, a local dev sign-in (`src/dev-auth.ts`, frontend `src/lib/auth.tsx`) replaces Clerk, so nothing does; `bun run seed` (`src/seed.ts`) fills the bank with made-up questions and history. The tests use the same embedded Postgres with fake sign-in, fake storage and a fake AI, so they need no network at all.

## How a request is checked

1. The browser gets a short-lived token (60 seconds) from Clerk and sends it as `Authorization: Bearer …`.
2. The API checks the token's signature with Clerk. If it's missing or invalid, the answer is `401 Sign in required`. This applies to every route except `GET /health`, including routes that don't exist.
3. The API looks up the student's row by their Clerk ID, creating it on the first visit.
4. Every database query filters on that student's ID. Another student's document returns the same `404` as a missing one, so IDs reveal nothing.

## API routes

| Route | What it does |
| --- | --- |
| `GET /health` | Health check, no sign-in |
| `GET /me` | The signed-in student (created on first visit) |
| `DELETE /me` | Deletes the student's files, database rows and Clerk account |
| `GET /documents` | Lists the student's uploads |
| `POST /documents` | Uploads a PDF or image, up to 4 MB (`file`, `title`, `kind`, `season`, `year`) |
| `GET /documents/:id` | One upload, with a file link that expires in 5 minutes |
| `PATCH /documents/:id` | Renames an upload, sets its term, or moves it to another course (`title`, `season`, `year`, `courseId`) |
| `DELETE /documents/:id` | Deletes one upload and its file |
| `POST /documents/:id/extract` | Has the AI split the upload into draft questions (see below), or read a syllabus or rubric into the course plan |
| `PUT /documents/:id/weights` | Saves a rubric's points per skill, as corrected (`weights: [{ skillId, points }]`) |
| `GET /documents/:id/questions` | The questions found in one upload, with steps and skill tags |
| `GET /courses` | Lists the student's courses, and the starter skill graphs on offer |
| `POST /courses` | Creates a course (`name`, optional `starter: "cs103"`) |
| `GET /courses/:id` | One course with its skills and their prerequisites |
| `PATCH /courses/:id` | Renames a course or changes its study mode (`name`, `mode`: `study_along` or `cram`) |
| `GET /courses/:id/plan` | The course plan: syllabus weeks with their skills, exams, rubric points, and the exam weights cram mode uses |
| `PUT /courses/:id/weeks` | Saves the whole syllabus, as corrected (`weeks: [{ week, startsOn, title, topics, skillIds }]`) |
| `POST /courses/:id/exams` | Adds an exam (`name`, `date`, optional `throughWeek`) |
| `PATCH /exams/:id` | Edits an exam (any of the fields above) |
| `DELETE /exams/:id` | Removes an exam |
| `DELETE /courses/:id` | Deletes a course and its skills; its uploads and questions stay |
| `POST /courses/:id/skills` | Adds a skill (`name`, `description`, `unit`, `layer` 1 to 6, `requires`) |
| `GET /courses/:id/questions` | The course's question bank, optionally `?skillId=` |
| `PATCH /skills/:id` | Edits a skill (any of the fields above) |
| `DELETE /skills/:id` | Deletes a skill and its tags |
| `GET /questions/:id` | One question with its steps |
| `PUT /questions/:id` | Saves a reviewed or corrected question and all its steps, and its exact answer key if it has one |
| `DELETE /questions/:id` | Deletes one question |
| `POST /questions/:id/attempts` | Starts practicing a question, or picks up the unfinished attempt (`fresh: true` always starts a new one) |
| `GET /questions/:id/attempts` | Past attempts at one question |
| `GET /attempts/:id` | One attempt: the question, the shuffled outline lines, the student's notes, work and feedback; once finished, how each skill moved, any cracks repaired, and the feedback notes |
| `DELETE /attempts/:id` | Deletes an attempt, its smaller problems and their photos |
| `POST /attempts/:id/unit` | Before stage 1: checks which units the question uses (`units`), one try |
| `POST /attempts/:id/unpack` | Stage 1: saves the goal and givens (`goal`, `givens`) and checks them |
| `POST /attempts/:id/symbols` | Stage 1, optional: saves the student's own definition of a notation symbol in the question (`symbol`, `text`), then shows its meaning |
| `POST /attempts/:id/symbols/:symbol/mark` | Stage 1, optional: the student's mark of whether their definition matched the meaning (`matched`) |
| `POST /attempts/:id/stage` | Moves to another stage (`stage`) |
| `POST /attempts/:id/outline` | Stage 2: checks an outline order (`stepIds`) |
| `POST /attempts/:id/outline/reveal` | Stage 2: shows the outline, recorded as a big hint |
| `POST /attempts/:id/work` | Stages 3 to 5: typed work and/or a photo (`stage`, `step`, `text`, `photo`, as form data), checked |
| `POST /attempts/:id/hint` | A hint for one stage or step (`stage`, `step`), up to 3 per step |
| `POST /attempts/:id/smaller` | Starts a smaller problem for one step's skill (`step`) |
| `POST /attempts/:id/focus` | Focus Mode: opens the lesson on the mistake in one piece of work (`responseId`), or picks it up where it was left |
| `POST /attempts/:id/focus/:mistake/answer` | Focus Mode: answers the part the student is on (`part`, with `choice` or `text`) and moves the lesson on |
| `POST /attempts/:id/focus/:mistake/next` | Focus Mode: done reading the explanation |
| `POST /attempts/:id/finish` | Ends the attempt with a confidence rating (`confidence` 1 to 4) and returns the finished attempt (as `GET /attempts/:id`) |
| `GET /courses/:id/home` | Everything the Home page shows: the one main action for where the student is, a study session for 10, 25 and 45 minutes, the unfinished question, and readiness, mastered and due counts (`?today=YYYY-MM-DD&dayStart=…`, the browser's date and local midnight) |
| `GET /courses/:id/progress` | Everything the Progress page shows: the study mode and plan, mastery, phase and next review date for every skill in a course (the skill map), what to practice next, each with its reason, the exam readiness estimate and when reviews come due (`?today=YYYY-MM-DD`, the browser's date) |
| `POST /skills/:id/practice` | Drills one skill: the bank's smallest question using it that wasn't practiced today, else a short problem the AI writes |

Uploads are capped at 4 MB because Lambda limits request size. Larger files will need direct-to-S3 uploads later.

## Splitting an exam into questions

1. The student picks **Split into questions** on an upload that belongs to a course.
2. The API marks the upload `running` and reads the file from S3. For a PDF, plain code (`pdf-split.ts`, no AI) reads its text and looks for numbered headings such as "Problem Two: Induction (10 Points)", "Question 3" or "4. (6 pts)". If it finds them, it groups the questions into batches of up to 4 questions and 8 pages, cuts out just those pages, and sends each batch to the AI in turn with the list of questions it should return. Points and topics read from the headings fill in anything the AI leaves out. A scan, a photo, or a PDF with no clear numbering goes to the AI whole, in one call. Either way the AI gets the course name and its current skill names, and nothing about the student.
3. The AI returns structured JSON (checked against a schema): each question's text, points and topic; every solution step a student would need, in order and one action each (usually 5 to 12), each with a concrete outline line that names the move without its result, the full work and 1 to 3 skill names; and 2 or 3 decoy outline lines. It reuses existing skills where it can and proposes new ones with a layer and prerequisites.
4. The API saves each batch as **draft** questions as soon as it arrives, and marks the upload `done` at the end (or `failed`, with a message safe to show).
5. The student reviews each question. The solution steps, answer key and decoys stay hidden behind **Show answer**, since the same student practices the question later. **Looks right** marks it reviewed, **Edit** fixes the text, reorders steps, changes skill tags or decoys.

If a question's answer is a DFA, NFA or regex, the AI also writes it as an exact answer key in a plain text format (see `automata.ts`), which the student can check and edit under Review.

Splitting again replaces the drafts but keeps reviewed questions and AI-written practice problems. If a run fails partway (usually the free AI being busy), the batches already saved stay, and the next **Split again** only sends the questions that are still missing. If a redo of a finished upload fails before saving anything, the upload stays `done` with its earlier drafts and shows the error. The request waits for the AI, which usually takes 1 to 3 minutes, so the Lambda timeout is 10 minutes. The browser doesn't wait on that request; it checks the upload's status every 5 seconds. If a run is still `running` after 12 minutes it's treated as crashed and can be restarted.

## Solving a question

A student practices a reviewed question from the bank. Each try is an **attempt**, and it moves through five stages. Everything the student does at a stage, and the feedback they get, is saved as a **stage response**.

Before stage 1, a quick **unit step** asks which units of the course the question uses, including earlier units it builds on. The student checks off units from the course's list (every unit its skills use, foundations first), and code checks the pick against the units of the skills on the question's real steps, no AI. There's one try: the feedback names the right units at once, then the student moves on. The question's units stay hidden until then, since they are the answer: once answered, they appear as small tags under the question (or, for a question with no unit step, its topic). The Progress page's next-up list never names a question's topic, or a new question's skills, for the same reason; a question being picked up shows its units as the same tags once its unit step is answered. The step is skipped for smaller problems and skill drills (the skill is already named), for questions whose skills have no unit, and in a course with only one unit. It isn't mastery evidence. The attempt's `unit_pending` flag holds the student at this step until they answer; attempts from before the step existed have it off.

1. **Unpack.** The student types the goal and the givens. The AI checks that the goal is right and nothing given is missing. Both notes stay in the margin notes from then on. Under them is an optional, closed-by-default **Define symbols** section: code (`src/symbols.ts`, no AI) finds standard notation in the question's LaTeX or Unicode, such as ∀, ∈, ⊆, ℘ or Σ. The student writes what each one means, then sees the reference meaning and marks whether theirs matched. Their words go into the margin notes. A symbol they marked right in their last two attempts that had it, the latest within 30 days, isn't asked again; it comes back after that as a review. Self-marks aren't mastery evidence.
2. **Outline.** The real outline lines are shuffled into a bank. Decoys fade in: the first time a student orders a question's outline, the bank holds only the real steps; once they've seen the right order on an earlier attempt (put it together or revealed it), new attempts mix in the decoys. The attempt stores this in `with_decoys`, so its bank never changes midway. The student taps lines into their outline and drags them into order. Code checks the order, no AI: the first wrong try says how many lines are in place, the second marks which ones, the third also marks lines that don't belong. The student can choose to see the outline instead, which is recorded.
3. **Set up.** The student writes out the givens placed into the plan (or for a proof, the assumptions and definitions), typed or as a photo. The AI checks it.
4. **Solve.** One outline step on screen at a time, with buttons to move between them (unsent work is kept). The student sends each step's work, typed or as a photo of handwriting, and the AI checks that step.
5. **Check.** The student writes the final answer and how it meets the goal. DFA, NFA and regex answers are checked exactly by code, which reports the shortest string the answer gets wrong. Other answers are checked by the AI. The student then rates their confidence and finishes.

**The screen while solving** shows only the question, one back button, the current stage (with a small link back to the one before) and the margin notes. The app header, with its pages and course picker, is hidden until the student leaves. The margin notes collect what the student has settled so far, in order: the goal, givens, the student's symbol definitions, outline, the latest set-up work and each step's latest work with its verdict. They sit beside the work on wide screens and fold into a tap-to-open panel above it on phones.

**Hints:** up to three per stage or step, each more direct (a guiding question, then the idea it relies on, then the move in words), never the work itself.

**Smaller problems:** on any solve step the student can branch into a smaller problem for that step's skill. The API picks the smallest reviewed question in the bank that uses the skill and has fewer steps, preferring ones not tried yet. If there's none, the AI writes one, saved in the bank as a practice problem. The smaller problem runs through the same five stages as a child attempt, and the original keeps its notes and work. Branching stops two levels deep.

**Focus Mode:** a short lesson on the mistake behind a wrong step, then back to the same step. `src/mistakes.ts` lists 10 common CS103 mistakes, each with a lesson written ahead of time and checked by a person.

1. *Naming the mistake.* When set-up or solve work is checked, the AI also gets the listed mistakes that fit the question's skills. If the work isn't right, it can name one of them in the same answer, or none. The name is saved with the work, so there's no extra AI call. A mistake that isn't on the list gets the usual feedback and no lesson.
2. *The offer.* Under the feedback, quiet after one miss (it may be a slip) and easier to see after two. While a lesson is on offer, the smaller problem stays in the background; it comes forward if the step still goes wrong after the lesson.
3. *The lesson.* One screen with one thing on it at a time: a quick question (right skips the explanation), the idea in 50 to 100 words with a second way to explain it, a problem where only the piece that went wrong is left to fill in, and a problem done alone. If that last one isn't right, the student gets the other explanation and one more problem, and then the lesson ends either way.
4. *Going back.* The question stays loaded underneath, so the student returns to the same step, with their work still in the box, at the same spot on the page. They can leave at any point and pick the lesson up later.

Choices are checked by code. Only the problem done alone goes to the AI, with its reference answer, so a visit takes one AI call, or two if the first one isn't right. Lessons aren't mastery evidence, so they never raise or lower mastery, and nothing in them is scored or timed. There's one lesson per mistake in an attempt; after that the student can look back at it. `bun run check:mistakes` runs 30 made-up answers through the real AI and counts how often it names the right mistake.

Work that wasn't right is also put back in the box whenever a student comes back to it, such as after a smaller problem.

**What the AI gets and never gives:** to check or hint, the AI gets the question, the stored solution, the student's notes and the work (with the photo, if any), and to check set-up or solve work, the list of mistakes that fit the question. It's told to judge the student's work on its own merits, to point at where a problem is without fixing it, and never to repeat the solution. The browser never receives the solution's work: an attempt only carries outline lines, and decoys aren't marked. If the AI fails or isn't set up, the work is still saved, marked "not checked".

## Mastery and reviews

Every skill's mastery and review date are computed from the student's history, not stored, so they always agree with it (deleting an attempt removes its effect).

**Evidence.** Each solve step that uses a skill gives one piece of evidence the first time it's checked in an attempt: right, half right, or wrong. Retrying after feedback doesn't count again, and asking for a hint or a smaller problem before the step is checked counts as wrong. Work the AI couldn't check isn't evidence. Evidence is saved together with the work, hint or smaller problem it comes from, or not at all, so mastery never counts something missing from the student's history. These rows are the `skill_evidence` table.

**Mastery** is Bayesian knowledge tracing: the chance the student knows the skill, starting at 10% and updated with each piece of evidence (learn 10%, slip 10%, guess 25%). 95% is mastered, which takes 4 right steps in a row for a new skill and more with mistakes. One slip after mastery drops it to about 83%, not to zero.

**Phases.** A skill is *new* with no evidence, *learning* until mastered, *secure* once mastered, and *maintaining* once its memory is expected to last 21 days or more.

**Reviews** use FSRS (the ts-fsrs library), per skill. The first time a skill is mastered it gets a schedule, counted as a good first review. After that, each finished attempt that used the skill is a review, graded from how it went: a wrong step is Again; half-right work, a revealed outline or low confidence is Hard; all right is Good; all right, certain and with no hints is Easy. Reviews are whole days apart, since each one is a full question.

**Next up** (the `next` part of `GET /courses/:id/progress`) picks, in order: an unfinished question; up to 3 reviews, each the question covering the most due skills (one question reviews several), skipping questions practiced in the last day; up to 3 weak skills, lowest layer first, each traced down to a weaker prerequisite that's also being learned, or to a quick check of a prerequisite never practiced; then up to 3 questions not tried yet, foundations first. A weak skill is drilled with the bank's question that uses it with the fewest steps, or a short problem the AI writes when every such question was practiced today.

**The skill map** (`GET /courses/:id/progress`, the Progress page) shows the course as blocks, one per unit (such as Logic or Regular languages), each filled with small tiles for its skills, so cracks show while zoomed out. Tapping a unit zooms into it, with its skills as full blocks, foundations first. A skill is dashed if not practiced, cracked amber while learning, green once mastered and solid green once lasting, with a clock when a review is due, a warning when the student felt sure but got a step wrong, and a sparkle when it was repaired this week. Tapping a skill shows its details, and the skills it builds on link to their own units. Units come from `skills.unit`: set in the starter graph, chosen by the AI for skills it adds (reusing the course's units), and editable on the Skills tab.

## Home

The app has three pages, with a course picker beside them: **Home**, **Courses** (the course's files, question bank, plan and skills) and **Progress** (study mode, readiness, next up and the skill map). Home shows one main action, chosen by plain code (`homeState` in `learning/sessions.ts`), the first that applies:

| Where the student is | Main action |
| --- | --- |
| No course | Add a course |
| Nothing to practice in the bank yet | Upload an exam, split it, or review the extracted questions |
| Exam today or tomorrow | Start a final review |
| Unfinished question, worked on in the last 3 days | Continue it |
| Nothing left to practice, or a question finished today and no review that can be done | Caught up, with "Keep studying anyway" |
| Study mode leaves out everything in the bank | Open the plan |
| Otherwise | Start a study session |

An older unfinished question stays as a "Pick up where you left off" row. It's named by its exam and question number, never its topic, which would give away the unit step.

**A study session** is a short list of questions that fits the time picked (10, 25 or 45 minutes). It uses the same picks as next up: due reviews and weak skills take turns, then questions not tried yet. Time per question is its number of steps times the student's own pace (the median minutes per step of recent questions finished within 90 minutes, or 2.5 until there are three). If nothing fits, the session is the shortest question, and Home says how long it is. A final review covers only what the exam does, ranked by exam share, and leaves out untried questions unless there's nothing else. The list is held in the browser while the student works, so finishing one question offers the next; leaving loses the list, and Home plans a new one.

## Study modes

Each course is studied in one of two modes, switched on the Progress page. Both build "next up" from the same bank with the same steps (unfinished, reviews, weak skills, new questions); the mode decides what's in scope and how it's ranked. The course plan behind them is on the Plan tab.

**Study along** (the default) follows the class. Once the course has syllabus weeks with dates, it only practices skills from weeks that have started, and questions that use a later skill wait. New questions from the newest week come first. Without a syllabus everything is open, so the syllabus is optional.

**Cram** ranks everything the next exam covers by how much it's worth times how much the student still has to learn (the exam share times one minus mastery), for weak skills and for new questions. Exam weights come from the best source there is: the newest rubric with points; else past real exams, where each exam counts equally, each question by its points and a question's points are split between its skills; else practice exams. Only reviewed questions count. When the next exam covers only some weeks ("through week 4"), skills from later weeks are left out and the shares are recomputed over the rest.

**Reviews before an exam.** In both modes, the next exam pulls reviews forward. FSRS plans for the long run, so if a skill's review would land after the exam, it comes due once the gap since it was last practiced reaches 20% of the time from then to the exam (at least a day), the best gap found by Cepeda et al. (2008). With an exam in 3 weeks, that's about every 4 days.

**A skill's week** is the first syllabus week that lists it. A skill no week lists takes the first week of any skill in its unit; one that still has no week is never held back, since the app can't tell when it's taught.

**Reading a syllabus or rubric.** Under Files, "Read syllabus" sends the file, the course name, the term on the upload and the course's skill names to the AI (`course-docs.ts`), which lists each week (number, first class day, title, topics, the skills it teaches) and each exam (name, date, last week covered). It may add skills the course lacks, marked "AI". Reading replaces the course's weeks, and updates exams with the same name. "Read rubric" lists each part's points and the skills it tests; a part's points are split between its skills. Both are drafts the student corrects on the Plan tab. Dates are calendar dates, and "today" is the browser's local date, accepted when it's within a day of the server's.

## Engagement

Everything here is plain code over the student's own mastery and history (`learning/engagement.ts`), computed when asked, with no points for activity, no streaks and nothing ranked against other students.

**Exam readiness** (the Progress page, both modes) is the expected share of the next exam's points: each skill's share of the exam times the chance the student gets it right today. That chance is the knowledge tracing estimate, and for a mastered skill it's multiplied by the FSRS forgetting curve, so the number slips a little between reviews and comes back when they're done. Shares come from the same sources as cram mode (rubric, then past exams, then practice exams), over the weeks the next exam covers. Without an exam date it covers the whole course; without weights every skill a bank question uses counts the same. The card shows the change from a week ago, each unit's readiness, and the three skills with the most points still to win.

**Crack repaired.** When a finished question takes a skill from learning to mastered, its summary shows a card with the climb, the checked steps it took and the first review date. The skill map marks skills repaired in the last 7 days.

**Feedback notes.** A finished question gets up to four specific sentences comparing it only with the student's own earlier work: better than last time on the same question, a first or longest clean solve, runs of different questions with a skill's steps all right, outlines right on the first try, coming back from a smaller problem, confidence against results, and the step where it broke. Earlier attempts that went worse are never brought up. The summary also shows how the question moved the readiness estimate.

**Review reminders.** The Progress page says how many reviews are ready and when the next ones come, with no penalty wording. "Add to my calendar" makes a one-day `.ics` event in the browser, which the student saves themselves; nothing is sent anywhere.

## Data model

| Table | Holds |
| --- | --- |
| `users` | One row per student: an internal ID and Clerk's user ID. No name or email. |
| `courses` | A student's course, such as CS103: a name, since one course collects exams from many terms, and its study mode (study along or cram) |
| `documents` | Each upload: owner, course, kind (exam, practice exam, syllabus, rubric, other), title, term (season and year, such as Fall 2024), file location, type, size, and AI split status |
| `skills` | One small skill in a course: name, description, unit (a part of the course, such as Logic), layer (1 is the foundation) and who added it (starter graph, AI or student) |
| `skill_prerequisites` | "Skill A builds on skill B" pairs |
| `questions` | One question from an upload, or a practice problem the AI wrote: number, text (Markdown with LaTeX), points, topic, draft or reviewed, and an exact answer key for DFA, NFA and regex answers |
| `steps` | One line of a question's solution, in order: outline line and full work. Decoy lines are steps marked `is_decoy`. |
| `step_skills` | Which skills each step uses |
| `attempts` | One try at a question by one student: stage, whether the unit step is still to answer, goal and givens notes, whether the outline is done (or was shown), confidence, and the parent attempt for a smaller problem |
| `stage_responses` | What the student did at a stage (typed work, an outline order, a photo, a hint asked for) and the verdict and feedback, with the common mistake behind it if the AI named one |
| `focus_sessions` | A Focus Mode lesson opened in an attempt: the mistake, the work it came from, how far it got, the answers given and how it ended |
| `symbol_definitions` | A notation symbol a student defined in an attempt's unpack: their words and whether they marked it as matching the meaning |
| `skill_evidence` | One piece of mastery evidence: a skill, the attempt and solve step, and whether the first checked try was right, half right or wrong |
| `syllabus_weeks` | One week of a course's syllabus: number, first class day, title, topics |
| `syllabus_week_skills` | Which skills each week teaches |
| `course_exams` | An upcoming exam: name, date, and the last week it covers |
| `rubric_weights` | Points per skill from a rubric upload |

For now every course belongs to one student, so the question bank is private like everything else. New courses can start from a starter skill graph (CS103's has 26 skills in 6 layers, from its public topic list) that the AI and the student then grow.

Files are stored in S3 under `users/<user id>/documents/<document id>`, and photos of work under `users/<user id>/attempts/<attempt id>/<response id>`. The original file name is never part of the path. Deleting a user deletes their courses, skills, documents, questions and attempts (database cascade) and their whole S3 folder. Deleting an attempt, a question or a document also deletes the photos of work that belong to it.

Mastery, review dates, the readiness estimate and the feedback notes aren't stored; they're computed from `skill_evidence` and finished attempts. Exam weights from past exams aren't stored either; they're computed from the reviewed questions' points and skills. Each table arrives with the milestone that uses it.

### Changing the schema

1. Edit `packages/api/src/db/schema.ts`.
2. Run `bun run db:generate` to write a new SQL file to `packages/api/drizzle/`. Commit it.
3. Tests and local dev apply it automatically. For AWS, run `bun run db:migrate` (with `AWS_PROFILE` set).

## Roadmap

1. **Foundations** (done): sign-in, database, every route checks who is asking.
2. **Question bank** (done): AI splits uploaded exams into questions, solution steps and skills, which you review.
3. **Solving flow** (done): five stages per question (unpack, outline, set up, solve, check), with step-level feedback, hints, exact automata checks and smaller problems.
4. **Mastery and reviews** (done): per-skill mastery, spaced reviews per skill, "next up" picks, the skill map.
5. **Modes** (done): cram mode (ranked by exam weight) and study-along mode (from a syllabus), with reviews timed to the next exam.
6. **Engagement** (done): exam readiness estimate, "crack repaired" moments, specific feedback on each finished question, review reminders without penalties.

### Backlog

Ideas to pick up later, not tied to a milestone yet. Nothing here is started.

- **An interactive set-up stage.** Replace stage 3 (set up) with an interactive breakdown of the outline, now that outlines list every step. This is where more interactivity would go, rather than inside the solve steps.
- **More of Focus Mode.** A quick check of the same idea a day later, lessons for more mistakes, and going a level deeper when a lesson isn't enough.
- **Shared question banks.** Opt-in banks shared between students of the same course or school: question text and solution steps only, never anyone's work or results (see [privacy](privacy.md#planned)).
- **Bigger uploads.** Direct-to-S3 uploads for files over the 4 MB Lambda limit.
