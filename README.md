# Fortsite

A study app that breaks exam questions into the small skills behind them, so practice can focus on the exact step a student keeps getting stuck on, like the proof technique inside a CS question or the calculus step inside a physics problem. The design is grounded in learning-science research and favors real retention over streaks and points.

The first course is Stanford CS103.

## Status

**All 6 milestones are done.** Students sign in, upload exams that only they can see, and have the AI split each exam into questions, solution steps and the skills each step uses. They review and correct what the AI found, and browse the question bank by skill. Then they practice any question in five stages (unpack, outline, set up, solve, check) with step-by-step feedback and hints that never give the answer, and can branch into a smaller problem when a step is too hard. The app tracks mastery of each skill from the steps they work, schedules spaced reviews per skill, picks what to practice next, and shows progress as a zoomable map of the course's units with the weak skills cracked. Two study modes build each session from the same bank: study along follows the class week by week from an optional syllabus, and cram ranks everything the next exam covers by what it's worth (from a rubric or past exams), with reviews timed to land before the exam. On top of that sits engagement that only rewards learning: an exam readiness estimate (each skill's share of the exam times the chance of getting it right), a "crack repaired" moment when a weak skill reaches mastery, specific notes on each finished question compared with the student's own earlier work, and review reminders with no streaks or penalties. Since then: a calmer solving screen that shows one stage and one step at a time, Focus Mode (a short lesson on the mistake behind a wrong step, then back to the same step), an optional "Define symbols" part of unpack, outlines that list every step, and an offline mode with made-up data for working without accounts. See the [roadmap](docs/architecture.md#roadmap).

## Run it locally

You need [Bun](https://bun.sh) and a free [Clerk](https://clerk.com) development app (for sign-in).

```bash
bun install
cp packages/api/.env.example packages/api/.env                  # add CLERK_SECRET_KEY, and GEMINI_API_KEY (free) for the AI
cp packages/frontend/.env.example packages/frontend/.env.local  # add VITE_CLERK_PUBLISHABLE_KEY
bun run dev
```

Then open http://localhost:5173. The local API runs on port 3000 with an embedded database, so no AWS is needed. Data is kept in `packages/api/.local/`.

No accounts or internet? `bun run seed` then `bun run dev:offline` signs you in as a made-up student with a made-up course. See [setup](docs/setup.md#offline-no-clerk-no-ai-no-internet).

Without an AI key everything works except the AI parts: splitting exams into questions, reading a syllabus or rubric, checking work while solving (work is still saved, marked "not checked"), hints, and writing new smaller problems. The app uses Google's free Gemini tier for now and switches to Claude when `ANTHROPIC_API_KEY` is set.

```bash
bun run test   # API tests: no network, AWS, Clerk or AI needed
```

## Docs

- [Setup guide](docs/setup.md): Clerk, Neon, AWS sign-in, secrets, deploying, troubleshooting
- [Architecture](docs/architecture.md): how the pieces fit, API routes, data model, roadmap
- [Privacy](docs/privacy.md): what data the app holds and the rules it follows
- [Decision log](docs/decisions.md): the bigger choices and why they were made
- [CLAUDE.md](CLAUDE.md): working notes for Claude Code

## Stack

[SST v3](https://sst.dev) on AWS (Lambda, S3, CloudFront) · [Hono](https://hono.dev) API · [React](https://react.dev) + [Vite](https://vite.dev) + [Tailwind](https://tailwindcss.com) + [shadcn/ui](https://ui.shadcn.com) · [Clerk](https://clerk.com) sign-in · [Neon](https://neon.tech) Postgres with [Drizzle](https://orm.drizzle.team) ([PGlite](https://pglite.dev) locally) · [Gemini API](https://ai.google.dev) (free tier, for now) / [Claude API](https://platform.claude.com) · [Bun](https://bun.sh)

## Project structure

```
fortsite/
├── docs/               # setup, architecture, privacy, decisions
├── infra/              # SST resources: API, bucket, site, secrets
├── packages/
│   ├── api/            # Hono API → Lambda
│   │   ├── drizzle/    # SQL migrations
│   │   └── src/        # app.ts, routes/, practice/ (the solving flow), learning/ (mastery and
│   │                   # planning), shared queries (queries.ts), AI (ai.ts, extract.ts,
│   │                   # course-docs.ts, tutor.ts), no-AI logic (pdf-split.ts, automata.ts,
│   │                   # symbols.ts), auth (plus dev-auth.ts for offline), seed.ts (made-up data), storage, db/
│   └── frontend/       # React site
├── scripts/dev-local.ts
└── sst.config.ts
```

## License

[MIT](LICENSE)
