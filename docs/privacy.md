# Privacy

Fortsite holds a student's handwriting, their mistakes, and a detailed map of what they don't know yet. That data is private by default, visible only to the student, and easy to delete.

This page describes how the app is built today. It is a design commitment, not a legal privacy policy. A proper policy and a review of the applicable laws will come before the app opens to other students.

## What the app holds

| Data | Where it lives | Who can see it |
| --- | --- | --- |
| Name and email | Clerk (the sign-in service) only, never copied into the app's database | The student |
| Clerk user ID | App database (`users` table) | The app, to know who is asking |
| Uploaded exams, syllabi, rubrics | Private S3 bucket | The uploader only |
| Upload details (title, kind, year, size) | App database (`documents` table) | The uploader only |
| Courses, skills, questions and solution steps | App database | The student who created them |

Planned data (photos of handwritten work, typed notes, attempts, mastery, review history) will follow the same rule: private to the student, never shown to others, never ranked against other students.

## Rules the code follows

- **Every route checks who is asking.** Every API route except the health check requires a valid Clerk sign-in token. Unknown routes are refused too.
- **Students see only their own data.** Every database query filters on the signed-in student. Someone else's document looks exactly like a missing one.
- **Files stay private.** The S3 bucket is not public. To open a file, the API issues a link that only works for 5 minutes, and only to the file's owner.
- **File names stay out of storage.** Files are stored by random ID, so a file named after a student doesn't put their name into storage paths.
- **No passwords.** Sign-in is handled entirely by Clerk.
- **Delete everything.** "Delete my data" removes the student's files, database rows and Clerk account in one step.
- **Logs never contain tokens or keys.** When a sign-in is rejected, only the reason is logged.
- **Only what's needed goes to the AI.** Splitting an exam sends the AI the file itself, the course name and the course's skill names. No user ID, name or email is sent. The file goes as-is, so anything printed on it (such as a name on a graded exam) is part of what the AI reads; it's told never to copy names, IDs or signatures into its output.
- **For now the AI is Google's free Gemini tier, which is not private.** Google's [pricing page](https://ai.google.dev/gemini-api/docs/pricing) says free-tier content is used to improve its products, and its terms allow human review. That's acceptable while the only user is the developer testing with blank course exams. Don't split graded work or anything with a name on it while Gemini's free tier is in use. **Before anyone else uses the app**, it must switch to a paid AI: Claude (Anthropic's [commercial terms](https://www.anthropic.com/legal/commercial-terms) currently say API inputs and outputs aren't used for training) or Gemini's paid tier. Setting `AnthropicApiKey` switches to Claude.
- **The AI only runs when asked.** Nothing is sent to Claude until the student presses "Split into questions" on a file.

## Planned

- **Paid AI before launch** (see above).
- **Export:** download everything the app holds about you.
- **Shared question banks:** strictly opt-in. Only question text and solution steps would be shared, never a student's work or results, and courses that forbid sharing past exams will be respected.
- **Age:** the app is for adults (18+) to start with. Today that's stated on the sign-in page. Real checks come before public launch.

## Reporting a problem

If you find a security or privacy issue, please report it privately through GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) on this repository, rather than opening a public issue.
