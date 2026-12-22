# Decision log

Short records of the bigger choices and why they were made, newest first. When a decision changes, add a new entry rather than editing the old one.

### 2026-12-22: Focus Mode's lessons are written ahead of time, and the AI only names the mistake
**Options:** the AI diagnoses each mistake and writes a lesson for it on the spot; a fixed list of mistakes with ready-made lessons, where the AI only picks from the list.
**Why:** Steph wants a wrong step to lead to its smallest gap, a short lesson, and back to the same place. Steph chose ready-made lessons for the first version. They can be checked by a person before a student sees them, open at once, can't give away the question's answer, and take one AI call a visit instead of several. The cost is coverage: a mistake that isn't one of the 10 gets feedback but no lesson. In one study a large model matched math mistakes to a fixed list correctly about half the time, and about three quarters of the time when the list was narrowed to the topic ([arXiv 2412.03765](https://arxiv.org/abs/2412.03765)), so the AI only sees mistakes that fit the question's skills, can answer "none", and the offer says the lesson "might help". `bun run check:mistakes` measures this on our own list. Each lesson says why the wrong idea is tempting, then why it fails, then the right one, since text that refutes a misconception teaches more than text that only states the fact.

### 2026-12-22: Lessons never touch mastery, and there's one per mistake in an attempt
**Why:** Steph's rule is that mastery shouldn't set students back, and a lesson the student chose to take shouldn't cost them anything. It shouldn't raise mastery either, since a problem solved a minute after reading how isn't evidence of lasting knowledge. A lesson has two rounds at most and then ends, with a smaller problem as the next step, so it can't become a loop. It isn't timed or scored.

### 2026-12-22: Home shows one action, and everything else has its own page
**Options:** a dashboard of cards; the Study tab as it was, with next up, readiness and the map on one page; one recommended action with a choice of time.
**Why:** Steph wants a student to open the site and be studying within five seconds. So Home has one filled button that fits where the student is (upload, review questions, continue, study, final review), or says they're caught up, and only three numbers. The Study tab became the Progress page, and files, bank, plan and skills moved under Courses. Steph's design was adjusted where it met earlier decisions: an unfinished question shows its exam and number, not its topic (the topic answers the unit step); the sentence about a skill counts first tries, since the app doesn't track kinds of mistakes; and lines state facts instead of cheering or urging. The greeting uses the first name from sign-in, in the browser only, so the database still holds no names. The new colors (warm off-white, white cards, one deep teal) apply to the whole app.

### 2026-12-22: Sessions are sized by the student's own pace, and a day can be finished
**Why:** "25 minutes" only helps if it's roughly true. A full question takes a while, so a short session is often one question, and Home says so rather than promise more. Reviews and weak skills alternate so a session mixes both. Weak skills and new questions could fill any day, so the day counts as done once a question was finished and no review can be done; more practice stays one click away. An unfinished question leads for 3 days, then steps back, so one abandoned question doesn't block the page.

### 2026-12-22: Big files split by job, with calculations apart from queries
**Why:** A code review Steph brought in found that changing one feature meant reading files of 500 to 1,200 lines that mixed routes, grading, queries and calculations. The API now has a file per resource (`routes/`), a folder for the solving flow (`practice/`) and one for mastery and planning (`learning/`), where the calculations are plain functions and separate files load their inputs. The practice screen has a file per stage. The stack, database schema, API responses and screens stayed the same. The review also suggested an `ai/` folder and a folder per feature for the other screens; those files are already one job each, so moving them would only change import paths.

### 2026-12-20: The outline lists every step, one concrete action each
**Why:** Steph found that split questions often came back with two vague outline steps, which don't tell a student what to actually do. The splitting prompt asked for "2 to 8 steps" with outline lines that hide the details, and the AI took the low end. Now it asks for every step a student would need, in order, one action per step (stating what to show, choosing the method, each definition, assumption, case, calculation or construction move, a check, and the conclusion), usually 5 to 12. Each outline line is a concrete instruction that names the move and what it acts on in this question, with good and bad examples in the prompt, but still leaves the step's result for the work, so ordering the outline and solving each step stay real practice (subgoal-labeling research, from Catrambone onward, finds that naming each small step of a worked solution helps students solve new problems). Decoys must be just as concrete so they can't be spotted by being vaguer, and smaller practice problems follow the same rule. Costs: ordering a longer outline takes longer, and the solve stage sends more steps for the AI to check, which uses more of the free tier's daily limit. Questions already split keep their old steps until their document is split again; reviewed questions are never replaced by a new split. The made-up seed questions were rewritten to the same standard. Turning the set-up stage into an interactive breakdown of the outline is planned separately.

### 2026-12-20: Defining symbols is an optional part of unpack, found by code and self-marked
**Why:** Steph wanted a step after the unit step that recognizes symbols and asks the student to define them, with the definitions added to the margin notes, and suggested putting it under unpack as an optional section rather than a new stage. Standard notation is a fixed list, so plain pattern matching over the question's LaTeX and Unicode finds it without AI, and works offline. Code can't grade a definition in the student's own words, so the student writes theirs first (generating it is what helps it stick), then sees the reference meaning and marks whether theirs matched. Because those marks are generous, they only decide which symbols stop being asked (right in the last two attempts that had the symbol, the latest within 30 days, so it comes back as a review) and aren't mastery evidence. The section starts closed, with a small grey header that lists the symbols still to define, so a glance shows whether it's worth opening; with nothing left to define it isn't shown. Letters a question defines for itself (L, M, f) stay with the givens.

### 2026-12-20: Offline mode with a local dev sign-in and made-up seed data
**Why:** The app needs to run on a machine with no internet and no real accounts, where Clerk can't be reached and the only way into the question bank (AI exam splitting) is off. The API already takes its sign-in as a plug-in, so the local API can use a dev sign-in instead (token `dev:<name>`), turned on only by `FORTSITE_DEV_AUTH=1`, listening on 127.0.0.1 and refusing other hosts. The Lambda handler never imports it (a test checks), and the frontend's dev sign-in exists only in the Vite dev server, so a deployed build can't contain it. `bun run seed` adds a made-up CS103-style course, written for the repo rather than taken from any exam, through the app's own routes where there are any, with back-dated history so mastery, reviews and readiness have something to show. A manual "add question" form was the other option; seeding was chosen because the history matters as much as the questions for testing the scheduler.

### 2026-12-20: A question's units show as tags, only after the unit step
**Why:** Steph asked for the units on each question to be small tag boxes that appear only once the first step (the unit step) is done, so the app doesn't hand out that step's answer before the student starts, and for looks. The Study tab's next-up list showed each question's topic ("Question 2.iv · Mathematical Induction") and, for a new question, its skill names, which together give the unit away; both are gone from that list (review and weak-skill items still name the skill they target, since that's why they're offered). On the solving screen, the units appear as tags under the question once the unit step is answered, or the topic for a question with no unit step. The margin notes no longer repeat the units, since the tags stay on screen. The question bank still lists topics and skills, since it's for browsing and filtering, not solving. Steph then asked for the tags on the next-up list's "Pick up" item too, once that question's unit step is answered.

### 2026-12-20: The solving screen shows one stage, and one solve step, at a time
**Why:** Steph asked for less on screen while working a question: only the question, a back button and what the current step needs, with earlier answers kept in the margin notes to refer to. Extraneous material on screen competes with the work for working memory (cognitive load research on split attention and redundancy), and the old screen showed the app header, course picker, tabs, a row of stage buttons and every solve step's card at once. Now the header, picker and tabs are hidden while solving, the stage row is a one-line heading ("Stage 4 of 5: Solve") with a small link back to the stage before, and the solve stage shows one outline step with "Next: step 3" and a link back. The margin notes grew from goal, givens and outline to everything settled so far: the units, the set-up and each step's latest work with its verdict, so the student can look back without leaving the step. The check stage's separate goal box went, since the goal is in the notes. On phones the notes fold into a panel above the work, closed at first, so the step itself stays near the top.

### 2026-12-20: Readiness is the expected share of exam points, with forgetting
**Options:** percent of skills mastered; expected points (share of the exam times the chance of getting each skill right); a predicted grade.
**Why:** The concept doc defines it as exam weight times mastery, per topic. Counting mastered skills would jump in steps and ignore half-known ones, and a predicted grade claims more than the app knows. So each skill's share of the next exam (rubric, then past exams, then practice exams, as cram mode ranks them) is multiplied by the chance the student gets it right today: the knowledge tracing estimate, and for mastered skills that times the FSRS forgetting curve, so the number honestly slips a little between reviews and comes back when they're done. It's shown in both modes. Without an exam date it covers the whole course; without weights every skill a question in the bank uses counts the same (skills no question uses can't be practiced, so they'd hold it down for nothing). The card shows the change from a week ago, the units, and the three skills with the most points still to win, which link to the skill map. A drop is explained as fading, with due reviews as the fix, not as a loss.

### 2026-12-20: "Crack repaired" means a skill crossed into mastery from Learn
**Why:** The concept doc wants to celebrate the exact thing that matters, right after the smaller-problem loop. A skill that reaches the mastery line while it was being learned (or after it slipped) gets a card on the question's summary: the climb in percent, how many checked steps it took, and when its first review comes; a smaller problem whose skill was repaired says to take it back to the original question. The skill map marks skills repaired in the last 7 days. A skill mastered within its very first question isn't called a repair, since there was no crack. It's computed from history like everything else (`masteredAt`, `timesMastered`), so nothing new is stored.

### 2026-12-20: Feedback notes are specific, compared only with the student's own past
**Why:** Informational praise raises motivation and generic or controlling praise doesn't (Deci, Koestner and Ryan 2001, in the concept doc). So a finished question gets at most four sentences, each naming what happened with numbers: better than the last try at the same question, a first or longest clean solve (every step right on the first try, no hints, outline not revealed), runs of different questions with a skill's steps all right, outlines right on the first try three times running, coming back from a smaller problem, an unsure feeling that turned out right, a confident miss, or the step where it broke. Earlier attempts that went worse are never brought up, a run only counts different questions (redoing one says less), and a question with nothing notable gets no notes rather than filler. No points, badges or streak counts.

### 2026-12-20: Review reminders are in the app and in the student's own calendar
**Options:** email; browser push notifications; in-app status plus an optional calendar file.
**Why:** Email would mean storing or fetching addresses, which the privacy rules keep out of the app, and push needs a service worker, keys and a scheduled job. The app already knows when reviews come due, so the Study tab says how many are ready and when the next ones come, and "Add to my calendar" downloads a one-day event the student saves themselves; the file is made in the browser, so nothing is sent anywhere. The wording carries no guilt: a review that waited is just scheduled from the day it's done (FSRS gives a late success more credit, not less), there's no need to clear them all at once, and there are no streaks or loss warnings. Email or push can come later if Steph wants them.

### 2026-12-20: A unit step comes before stage 1, checked by code with one try
**Options:** pick one unit (the one most of the question's skills use); check off every unit the question uses; nothing to pick, just show the unit.
**Why:** Steph asked for a first step where the student checks off which unit a question is from and gets instant feedback. Naming the unit is a retrieval cue: in mixed practice (reviews, cram) the student has to recognize what kind of problem it is before choosing a method, which is what interleaving research says blocked practice skips. The right answer comes from the units of the skills tagged on the question's real steps, so it needs no AI and stays in step with the tags. Most CS103 questions mix a technique with a topic (an induction proof about graphs), and a single "main" unit would nearly always be Proof techniques, so the student checks every unit the question draws on. The step asks which units a question *uses*, not which unit it's *from*, because a question set in one unit often builds on earlier ones (Steph's wording change). There's one try, and the feedback names the right units right away, so it stays a few seconds' warm-up rather than a gate to grind through. It isn't counted as mastery evidence, since units aren't skills on the map. It's skipped where the answer is already known (smaller problems, drills on one skill) or there's nothing to choose (no units, or a course with one).

### 2026-12-20: Study modes share one session builder
**Options:** separate session builders for cram and study along; one builder ("next up") that each mode narrows and reorders.
**Why:** The build plan's "done when" is that both modes build a session from the same bank. One builder keeps the concept doc's order (unfinished, due reviews, weak skills, new questions) and the prerequisite tracing in both modes. Study along limits it to skills from weeks that have started and tries the newest week's questions first. Cram limits it to what the next exam covers and ranks by exam share times what's left to learn, as the concept doc says. Study along is the default, and without a syllabus it opens everything, so the syllabus stays optional (the backlog's "offer, never require").

### 2026-12-20: Exam weights: rubric, then past exams, then practice exams, computed when asked
**Why:** That's the concept doc's order. A rubric's points are stored, since they come from a document the student can correct. Weights from exams are computed from the reviewed questions' points and skills, like mastery, so fixing a question's tags or points changes them at once. Each past exam counts equally so one long exam doesn't drown out the rest; a question's points are split evenly between its skills, since the app can't tell which skill carries more of them. When several rubrics are uploaded, the newest one with points is used.

### 2026-12-20: The next exam pulls reviews forward to a fifth of the time left
**Why:** The concept doc cites Cepeda et al.: for a test some time away, the best gap between reviews is about 20% of the time until the test. FSRS schedules for long-term memory, so a review it plans after the exam is moved to when the gap since the skill was last practiced reaches 20% of the time from then to the exam (at least a day). Reviews FSRS already puts before the exam stay where they are. It applies in both modes, which covers study along's "reviews timed to each exam date".

### 2026-12-20: A skill's week falls back to its unit, and unknown skills are never held back
**Why:** The syllabus maps topics to the skills that existed when it was read, but the AI keeps adding skills as it splits exams. Rather than hide those forever in study along mode, a skill no week lists takes the first week of its unit's other skills, and a skill with no unit match stays open. Hiding something the app can't place would be worse than offering it early.

### 2026-12-20: "Today" is the student's local date
**Why:** Syllabus weeks and exams are calendar dates, and the server runs in UTC, so in the evening in the US the server's date is already tomorrow. The browser sends its local date, and the API accepts it when it's within a day of its own.

### 2026-12-14: The progress view is a zoomable map of units, not a pyramid
**Options:** a tapered pyramid of layers; blocks nested by prerequisites; a zoomable map of the course's units, each holding its skills.
**Why:** Steph chose the unit map. The CS103 graph isn't pyramid-shaped (some upper layers have more skills than the base), so a pyramid either wrapped into uneven rows or squeezed names until they were unreadable, worst on a phone. Nesting by prerequisites repeats shared foundations: Direct proof would sit inside a dozen parents. Units nest cleanly, so each skill appears once. Zoomed out, each unit shows a small tile per skill, so cracks are visible from the top; zoomed in, skills are listed foundations first, and each skill links to what it builds on. Skills got a `unit` (migration 0006 fills it in for starter-graph skills). The AI picks one for skills it adds, and the student can change it. This replaces the earlier "pyramid is the Study tab" entry's picture; the Study tab itself stays.

### 2026-12-14: A due review is a full question covering the most due skills
**Options:** a full reviewed question that uses the due skills; a short one-skill problem the AI writes per due skill; offer both each time.
**Why:** Steph chose the full question. The concept doc says mastered skills should come back inside full questions in new contexts, so the student practices spotting when to use a skill, not just doing it. One CS103 question uses several skills, so the app picks the question that covers the most due skills, and every skill in it gets its review. It costs no AI calls. Questions practiced in the last day are skipped, so a review isn't the question just done.

### 2026-12-14: Mastery is knowledge tracing on the first checked try at each step
**Options:** recent accuracy (about 80% over the last few tries); Bayesian knowledge tracing; something fitted to data.
**Why:** The concept doc suggests starting simple, but knowledge tracing is barely more code, is the standard in tutoring systems, and handles the two cases that matter: one slip doesn't erase a mastered skill, and a lucky step doesn't make one. Only the first checked result per step in an attempt counts (retrying after feedback is learning, not evidence of what was known), and asking for a hint or a smaller problem first counts as a miss, as in the classic tutors. Half-right counts as half. The numbers are textbook starting values (start 10%, learn 10%, slip 10%, guess 25%, mastered at 95%); with real data they can be fitted per skill.

### 2026-12-14: Mastery and review dates are computed, not stored
**Why:** They're replayed from the evidence and finished attempts each time they're needed. That's fast for one student's history, means deleting an attempt or changing a number above updates everything consistently, and leaves nothing to drift out of sync. If it gets slow with many students, the result can be cached in a table without changing the rules.

### 2026-12-14: FSRS schedules reviews per skill, starting at mastery
**Why:** The build plan named ts-fsrs (open source, MIT, TypeScript). Reviews are per skill, not per question, since one skill appears in many questions. A skill gets a schedule the first time it's mastered (Learn moves to Secure); before that it's drilled, not reviewed. Each finished attempt that uses the skill is a review, graded from how it went, and confidence counts: an unsure right answer is Hard so it comes back sooner, as the concept doc asks. Same-day learning steps are off and dates aren't randomized, because a review is a whole question, not a flashcard. A skill moves from Secure to Maintain when its memory is expected to last 21 days, the usual "mature" line.

### 2026-12-14: Next up follows the session builder, and traces weak skills down
**Why:** The concept doc's order: unfinished work, then due reviews, then weak skills, then new questions. A weak skill points to its prerequisites only when one is also being learned and is weaker, or, for a struggling skill, when one was never practiced (a quick check), so the student drills the real gap rather than a skill that's nearly there. Each item says why it was picked. The list is suggestions, not a forced queue, so the student keeps the choice the engagement research favors.

### 2026-12-14: The pyramid is the Study tab
**Why:** The concept doc makes the pyramid the main progress screen, and the milestone's goal is that the app chooses what to practice next. So the course opens on a Study tab with Next up above the pyramid. Blocks show mastery as a percentage and phase as color, with cracks for skills being learned, a clock for due reviews, and a warning for a step that was wrong while the student felt sure (the concept doc's "confident wrong answer marks a misconception"). No points, streaks or badges.

### 2026-12-14: Decoys fade in, and review hides the answer
**Options:** always mix decoys into the outline bank; leave them out the first time through a question; drop them. Separately: show the solution and decoys on the review screen, or hide them behind a button.
**Why:** Distractors in Parsons-style ordering problems make novices slower without always helping them learn more (Harms et al., ICER 2016), but decoys that match real mistakes help students tell a right move from a tempting wrong one. So the first time through a question has only the real steps, and decoys join once the student has seen the right order. Whoever uploads an exam also reviews and practices it, so the review screen keeps the solution, answer key and decoys hidden until **Show answer** is pressed.

### 2026-12-14: Code finds the questions, the AI gets them in small batches
**Options:** keep sending the whole exam in one AI call; have code find the questions but still send the whole file; have code find the questions and send a few at a time.
**Why:** Writing solution steps, skill tags and decoys needs reasoning, so the AI still does that. But finding where each question starts doesn't: exams number their questions, and most PDFs have a text layer. Plain code reads the text, finds the numbered headings (and a separate solutions section, if any), and sends the AI only the pages of up to 4 questions per call. Smaller calls are less likely to time out or hit "overloaded" on Gemini's free tier, a failure only loses one batch, finished batches are saved right away, and the next run picks up the missing questions instead of starting over. Since the code tells the AI exactly which questions to return, it can't skip or invent a question. Scans, photos and unnumbered PDFs still go to the AI whole, as before. The total AI work per exam is about the same; this mainly makes it more reliable on the free tier.

### 2026-12-14: The term goes on each upload, not the course
**Options:** term on the course; term on each upload; both.
**Why:** Past exams come from many offerings of a class, so "Fall 2024" describes an exam, not the course. With the term on each upload, one CS103 course collects every year's exams into a single skill graph, and the bank can list newer exams first (cram mode will lean on that). Each upload gets an optional season (winter, spring, summer, fall) next to its year, editable after upload. The course's free-text term was dropped, along with any values already saved in it.

### 2026-12-14: "Delete my data" lives on a Settings page
**Why:** It sat at the bottom of every page, where it was easy to hit by accident and hard to find on purpose. People look for account deletion under settings, so there's now a Settings button in the header, and deleting takes two deliberate steps: open the panel, then type DELETE before the final button turns on. The browser's pop-up prompt was replaced with an in-page form, which is clearer and works the same on phones.

### 2026-12-14: One shared file talks to the AI
**Why:** Splitting exams and the tutor each had their own copy of the Claude and Gemini code (sending files, error handling, reading the answer). Now `ai.ts` holds it once and each caller only writes its prompts and its messages for students. Switching models, or adding a cheaper one, is a change in one place. Also moved the API to Node 22, since Node 20 is past end of life.

### 2026-12-14: The tutor checks work against the stored solution, never shows it
**Why:** The learning research behind the app found that answer-giving AI lowered exam scores, while a tutor grounded in a checked solution was both accurate and helpful. So the AI gets the reviewed solution as a reference, is told to judge the student's own approach on its merits and point at the problem without fixing it, and the browser never receives the solution's work. Only reviewed questions (and the AI's own practice problems) can be practiced, so the reference has been checked by a person. The tutor uses the same AI as splitting (Gemini free now, Claude when its key is set), at lower effort, since a check should take seconds, not minutes.

### 2026-12-14: Outline orders and automata answers are checked by code
**Why:** An outline order is either right or not, so code checks it instantly and for free, and feedback gets more specific with each wrong try (counts, then which lines are in place, then which don't belong), as in Parsons problem research. DFAs, NFAs and regexes can be compared exactly: the checker turns both answers into automata and searches for the shortest string they disagree on. That's precise feedback no AI can match, costs nothing, and gives a counterexample to trace rather than the answer.

### 2026-12-14: Smaller problems come from the bank first, then the AI
**Options:** always have the AI write one; only use the bank; bank first, then the AI.
**Why:** A real exam question that uses the same skill with fewer steps is reviewed and free to use. The bank is small at first, so when nothing fits the AI writes one, saved as a practice problem in the bank (marked as written by the AI) so it can be reviewed and reused. The loop stops two levels deep, as the concept doc says, so the student doesn't get lost.

### 2026-12-14: Typed work or photos, checked one step at a time
**Why:** CS103 work is mostly handwritten proofs and diagrams, so a photo is the natural input, and typing stays available for short steps and automata answers. Checking one step at a time is how the concept doc's "each step checked" works: feedback lands where the mistake is. Photos follow the upload limits (4 MB, JPEG, PNG or WebP), because they go through Lambda and the AI can't read HEIC.

### 2026-12-14: Tap to add, drag to reorder, for the outline
**Why:** Pure drag and drop between two lists is fiddly on a phone, which is where photos of work come from. Tapping a line moves it from the bank into the outline, and dnd-kit handles reordering by mouse, touch or keyboard, with arrow buttons as a fallback.

### 2026-12-13: Use Gemini's free tier until the app is worth paying for
**Options:** Gemini 3.8 Flash free tier, Claude (paid), free text-only models (Groq, OpenRouter).
**Why:** Steph doesn't want to pay while the app is just starting. Gemini's free tier is the most widely used free option that reads PDFs and photos directly, math included; the free text-only services can't read exam files. The trade-off is privacy: Google says free-tier content is used to improve its products. That's acceptable for one developer testing with blank exams, and the app must switch to a paid AI before anyone else uses it. Both are behind the same interface, so switching is setting `AnthropicApiKey`; Claude wins when both keys are set.

### 2026-12-13: Claude Opus 5.5 with structured output splits exams
**Options:** Claude Opus 5.5, a cheaper Claude model, a separate OCR step first.
**Why:** Claude reads PDFs and photos directly, including math and diagrams, so no separate OCR step is needed. The answer is checked against a JSON schema, so the API never has to guess at free text. Opus 5.5 was chosen for accuracy on proofs, since a wrong solution or skill tag teaches the wrong thing. It costs roughly 30 to 60 cents per exam; a cheaper model can be tried later by changing one line in `extract.ts` and comparing results on the same exams. If the model declines a request, the API's server-side fallback retries it on another model.

### 2026-12-13: The AI's questions are drafts until the student reviews them
**Why:** The AI will sometimes split a question wrongly, write a flawed step or pick the wrong skill. Keeping a draft or reviewed status on each question means later milestones can practice only reviewed questions, and re-running the AI never overwrites work the student has already checked.

### 2026-12-13: Splitting waits inside the API request, and the browser polls
**Options:** wait inside the request; a background job (a queue or a second Lambda).
**Why:** It's the least machinery for one student. Lambda function URLs allow up to 15 minutes, and an exam takes 1 to 3. The database records `running`, `done` or `failed`, so the page shows progress and survives a refresh. If many students upload at once, or exams get long, this moves to a background job.

### 2026-12-13: Courses and skill graphs are private to each student for now
**Why:** The build plan treats course content as shareable, but sharing past exams needs opt-in and respect for course policies. Starting private keeps the privacy rule simple ("only you see your data") and every query filters by owner. Shared banks can copy or link reviewed questions later.

### 2026-12-13: Start each course from a starter skill graph
**Why:** If the AI invented every skill from scratch, two exams would produce near-duplicates ("Induction" and "Proof by induction"). Giving it a starter graph (26 CS103 skills in 6 pyramid layers, from the course's public topic list) and asking it to reuse those names keeps tags consistent across exams. It can still add skills, marked "AI", and the student can edit any of them.

### 2026-12-13: Decoy outline lines are stored as steps
**Why:** The outlining stage (milestone 3) shows the real steps shuffled with a few wrong ones. Storing decoys in the same `steps` table, marked `is_decoy`, means the outline bank comes straight from one table with nothing to keep in sync.

### 2026-12-13: Sign in to AWS with `aws login`, not IAM Identity Center
**Why:** On this account type, enabling Identity Center permanently converts the account into an organization management account, which a one-person project doesn't need. `aws login` gives temporary credentials using the normal console sign-in. A small `credential_process` profile bridges it for SST. See [setup](setup.md#sign-your-computer-in-to-aws).

### 2026-12-13: Run everything in us-east-2
**Why:** The AWS account's built-in rules only allow regional services (Lambda, S3, Parameter Store) in its sign-up region, us-east-2. The Neon database was moved there too, while it was still empty, so database calls don't cross regions.

### 2026-12-13: Neon for Postgres
**Options:** Neon, Supabase, Amazon Aurora Serverless.
**Why:** It has a free tier, sleeps when idle, and works well from Lambda over a pooled connection. Aurora would need a VPC and cost money while idle. Supabase's free projects pause after a week of inactivity. The code only needs a connection string, so switching later is easy.

### 2026-12-13: PGlite for local development and tests
**Why:** It's a real Postgres that runs inside the process, so local development and tests need no database server or AWS. They also run the same migrations as production.

### 2026-12-13: Store only Clerk's user ID, not names or emails
**Why:** It means less personal data to protect. Clerk already holds account details, and the app only needs a stable ID to know who owns what.

### 2026-12-13: Clerk for sign-in
**Why:** It was already planned for the project. It means the app stores no passwords and gets email verification, sessions and account deletion without custom code.

### 2026-12-13: Uploads go through the API, capped at 4 MB
**Why:** It's simple, and it keeps every upload behind the sign-in check. Lambda limits request size, so larger files will need direct-to-S3 uploads (a signed upload link per file) later.

### 2026-12-13: Removed the JSON `fileUrl` upload route
**Why:** It let anyone register any web address as an exam. That wasn't needed and invited misuse.

### 2026-12-13: Keep SST, Hono, React and S3 from the starter
**Why:** It's a sound base. One command deploys the API, the site and storage together, and the API was already testable without AWS. The unused Clerk reference app and the Vite starter files were removed.

### Learning design
The study method behind the app (a skill graph, try-first practice, five solving stages, spaced review, and avoiding "fun over retention" design) was worked out before the build started. It will be summarized here as the features that use it are built.
