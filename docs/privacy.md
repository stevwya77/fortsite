# Privacy

Fortsite holds a student's handwriting, their mistakes, and a detailed map of what they don't know yet. That data is private by default, visible only to the student, and easy to delete.

This page describes how the app is built today. It is a design commitment, not a legal privacy policy. A proper policy and a review of the applicable laws will come before the app opens to other students.

## What the app holds

| Data | Where it lives | Who can see it |
| --- | --- | --- |
| Name and email | Clerk (the sign-in service) only, never copied into the app's database | The student |
| Clerk user ID | App database (`users` table) | The app, to know who is asking |
| Uploaded exams, syllabi, rubrics | Private S3 bucket | The uploader only |
| Upload details (title, kind, term, size) | App database (`documents` table) | The uploader only |
| The student's own AI key, if they add one | App database (`student_ai_keys`), encrypted | Nobody: the app uses it for that student's work and never shows it again |
| Courses, skills, questions and solution steps | App database | The student who created them |
| Photos of handwritten work | Private S3 bucket | The student only |
| Typed notes and work, symbol definitions, feedback, hints, confidence ratings | App database (`attempts`, `stage_responses`, `symbol_definitions`) | The student only |
| Mastery evidence (how each checked step went, per skill) | App database (`skill_evidence`) | The student only |
| Course plan: syllabus weeks, exam dates, rubric points, study mode | App database (`syllabus_weeks`, `course_exams`, `rubric_weights`, `courses`) | The student only |

Mastery estimates, review dates, the exam readiness estimate and the feedback notes on finished questions are computed from that evidence and the student's attempts when the student asks for them, and are never stored separately, so deleting an attempt or the account removes them too. They're private to the student, never shown to others, never ranked against other students, and never sent to the AI.

## Rules the code follows

- **Every route checks who is asking.** Every API route except the health check requires a valid Clerk sign-in token. Unknown routes are refused too. The offline dev sign-in (for coding without accounts) exists only in the local API on 127.0.0.1 and the Vite dev server; the deployed app never includes it.
- **Students see only their own data.** Every database query filters on the signed-in student. Someone else's document looks exactly like a missing one.
- **Files stay private.** The S3 bucket is not public. To open a file, the API issues a link that only works for 5 minutes, and only to the file's owner.
- **File names stay out of storage.** Files are stored by random ID, so a file named after a student doesn't put their name into storage paths.
- **No passwords.** Sign-in is handled entirely by Clerk.
- **Delete everything.** "Delete my data" on the Settings page removes the student's files, database rows and Clerk account in one step, after they type DELETE to confirm.
- **Logs never contain tokens or keys.** When a sign-in is rejected, only the reason is logged.
- **Only what's needed goes to the AI.** Splitting an exam sends the AI the file itself, the course name and the course's skill names. Reading a syllabus or rubric sends the same, plus the term on the upload; the AI is told to leave out staff names and contact details. Checking work or giving a hint sends the question, its stored solution, the student's typed notes and work, and the photo of work if there is one. No user ID, name or email is sent with either. The file goes as-is, so anything printed on it (such as a name on a graded exam) is part of what the AI reads; it's told never to copy names, IDs or signatures into its output.
- **Settings names the company that gets your work.** By default that's the app's own AI. A student can add their own Claude or Gemini key instead, and then their files and work go only to that company. If the key stops working, the app says so rather than switching to its own AI. The key is encrypted (AES-256-GCM) with a secret kept outside the database, tied to its owner, used only for their work, never sent back to the browser or logged, and deleted by "Remove key" or "Delete my data". A free Gemini key has the same limits as the app's (next point).
- **For now the app's own AI is Google's free Gemini tier, which is not private.** Google's [pricing page](https://ai.google.dev/gemini-api/docs/pricing) says free-tier content is used to improve its products, and its terms allow human review. That's acceptable while the only user is the developer testing with blank course exams. Don't split graded work or anything with a name on it while Gemini's free tier is in use, and keep names off photos of your work. **Before anyone else uses the app**, it must switch to a paid AI: Claude (Anthropic's [commercial terms](https://www.anthropic.com/legal/commercial-terms) currently say API inputs and outputs aren't used for training) or Gemini's paid tier. Setting `AnthropicApiKey` switches to Claude.
- **The AI only runs when asked.** Nothing is sent to the AI until the student presses "Split into questions" (or "Read syllabus", "Read rubric") on a file, or sends work to be checked or asks for a hint. Outline orders, symbol definitions and DFA, NFA and regex answers are handled by code and never sent to the AI.
- **Review reminders stay on the device.** "Add to my calendar" builds the calendar file in the browser for the student to save; the app sends no email or notifications and stores no contact details.
- **Photos of work stay private.** They're stored by ID, never by file name, are only shown to their owner through 5-minute links, and are deleted with their attempt, question or document.

## Planned

- **Paid AI before launch** (see above).
- **Export:** download everything the app holds about you.
- **Shared question banks:** strictly opt-in. Only question text and solution steps would be shared, never a student's work or results, and courses that forbid sharing past exams will be respected.
- **Age:** the app is for adults (18+) to start with. Today that's stated on the sign-in page. Real checks come before public launch.

## Reporting a problem

If you find a security or privacy issue, please report it privately through GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) on this repository, rather than opening a public issue.
