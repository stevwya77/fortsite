# Setup guide

How to get Fortsite running from scratch: first on your own computer, then on AWS. It takes about an hour the first time, and most of that is creating accounts.

You need a Mac or Linux machine with [Bun](https://bun.sh) and [Git](https://git-scm.com) installed.

## 1. Run it locally

Local development needs only a Clerk account. The database and file storage run on your machine.

### Create a Clerk app (sign-in)

1. Sign up at [dashboard.clerk.com](https://dashboard.clerk.com) and choose **Create application**.
2. Name it "Fortsite". For sign-in options, **Email** alone is the most private choice. Google sign-in shares the student's name and photo with Clerk.
3. Open the [API keys page](https://dashboard.clerk.com/~/api-keys) and keep it open. You need two keys:
   - **Publishable key** (`pk_test_…`) is safe to use in the browser.
   - **Secret key** (`sk_test_…`) must stay private. Never commit it, paste it in chat, or put it in frontend code.

### Add the keys

```bash
git clone https://github.com/stevwya77/fortsite.git
cd fortsite
bun install
cp packages/api/.env.example packages/api/.env
cp packages/frontend/.env.example packages/frontend/.env.local
```

Open each new file in an editor and replace the placeholder:

| File | Line |
| --- | --- |
| `packages/api/.env` | `CLERK_SECRET_KEY=sk_test_…` |
| `packages/api/.env` | `GEMINI_API_KEY=…` (optional, see below) |
| `packages/frontend/.env.local` | `VITE_CLERK_PUBLISHABLE_KEY=pk_test_…` |

### Get a free Gemini API key (for the AI parts)

The AI that splits exams into questions, and the tutor that checks work and gives hints, use Google's Gemini on its free tier for now. Without a key, the app runs, but **Split into questions** returns an error work you send while solving is saved as "not checked", and hints are off.

1. Sign in at [Google AI Studio](https://aistudio.google.com) with a Google account and choose **Get API key**, then **Create API key**. No credit card is needed. Don't turn on billing unless you mean to pay.
2. Treat the key like a password.
3. Put it in `packages/api/.env` as `GEMINI_API_KEY=…`.

The free tier has daily and per-minute limits, which are plenty for one person splitting a few exams. Solving uses more calls (one per check or hint), so a long practice session can reach the per-minute limit; wait a minute and try again. Google may use what you send on the free tier to improve its products, so split blank exams, not graded work with your name on it. See [privacy](privacy.md).

### Later: switch to Claude (paid, private)

1. Sign in at [platform.claude.com](https://platform.claude.com), add credit under **Billing** and set a monthly spend limit.
2. Under **API keys**, create a key named "Fortsite". It starts with `sk-ant-` and is shown once.
3. Put it in `packages/api/.env` as `ANTHROPIC_API_KEY=…`, and for AWS run `bunx sst secret set AnthropicApiKey sk-ant-…`. Claude is used whenever this key is set.

Splitting one exam costs roughly 30 to 60 cents with Claude Opus 5.5, depending on its length. Each check or hint while solving is a much smaller call. These are estimates; the Console's usage page shows the real figures.

### Optional: let students add their own AI key

Students can add their own Claude or Gemini key in Settings once the API has a secret to encrypt it with. Make one with `openssl rand -base64 32` and put it in `packages/api/.env` as `AI_KEY_SECRET=…`. Without it, Settings doesn't offer the choice. Use a different secret for each stage, and don't change it later: saved keys can't be read without it, and students would have to add theirs again.

Check that Git ignores both files. Neither should appear in `git status`.

### Start it

```bash
bun run dev
```

Open http://localhost:5173, sign up, and upload a PDF. Your local data is kept in `packages/api/.local/`, and deleting that folder resets it.

### Offline: no Clerk, no AI, no internet

For working without any accounts or network, the app has a local dev sign-in and made-up data. You need Bun and the installed dependencies (`bun install` needs the internet once), and no `.env` files.

```bash
bun run seed          # adds a made-up CS103-style course for the dev student
bun run dev:offline   # starts the API and frontend with dev sign-in
```

Open http://localhost:5173 and press **Sign in**: you're the made-up student "student", with ten questions (one still a draft to review), a syllabus, a midterm date and about three weeks of practice history. DFA, NFA and regex answers are checked exactly; other work is saved as "not checked" because there's no AI.

Run the seed while the API is stopped, since the embedded database allows one process at a time. It only adds the data once; `bun run seed --reset` deletes the dev student's data and adds it again. To try a second student, start with `VITE_DEV_USER=sam bun run dev:offline` and sign out and in again: that is a different, empty account.

Dev sign-in signs in anyone who can reach the API, so it is only in the local API: it needs `FORTSITE_DEV_AUTH=1`, listens on 127.0.0.1 only and turns away requests addressed to any other host. The deployed API never includes it, and the frontend only offers it in the Vite dev server, never in a build.

## 2. Deploy to AWS

### Create a Neon database

1. Sign up at [neon.tech](https://neon.tech) and create a project in **AWS US East 2 (Ohio)**. It must be in the same region as the app (see [AWS region](#aws-region) below).
2. Click **Connect**, turn on **Connection pooling**, and copy the connection string. It starts with `postgresql://` and has `-pooler` in the host name. It contains a password, so treat it like a key.

### Sign your computer in to AWS

This uses `aws login`, which signs in with your normal AWS console account and gives your computer temporary credentials (up to 12 hours). No permanent access keys are stored.

1. Install or update the AWS CLI to version 2.32 or newer: `brew install awscli` or `brew upgrade awscli`.
2. Sign in, and answer `us-east-2` if asked for a region:
   ```bash
   aws login --profile fortsite-signin
   ```
   If it asks to set up AWS skills or an MCP server for AI agents, answer `n`.
3. SST may not understand this new login type yet, so add a bridge profile. Open `~/.aws/config` and add:
   ```ini
   [profile fortsite]
   credential_process = aws configure export-credentials --profile fortsite-signin --format process
   region = us-east-2
   ```
4. Check it:
   ```bash
   export AWS_PROFILE=fortsite
   aws sts get-caller-identity
   ```
   It should print your account details.

Each day, run `aws login --profile fortsite-signin` again. In each new terminal, run `export AWS_PROFILE=fortsite` before any SST command.

### Save the secrets

SST stores secrets encrypted in your AWS account, separately for each stage.

```bash
bunx sst secret set DatabaseUrl 'postgresql://…'
bunx sst secret set ClerkSecretKey sk_test_…
bunx sst secret set ClerkPublishableKey pk_test_…
bunx sst secret set GeminiApiKey …        # free AI for now (or AnthropicApiKey for Claude)
bunx sst secret set AiKeySecret "$(openssl rand -base64 32)"   # once: lets students add their own AI key
```

### Create the tables and deploy

```bash
bun run deploy
bun run db:migrate
```

Run `bun run db:migrate` again after any deploy that adds a file to `packages/api/drizzle/`, such as the question bank or solving tables.

The first deploy takes 5 to 10 minutes. It ends by printing `Frontend` (the site), `Api` and `ExamFiles` (the bucket). Open the `Frontend` URL and sign in.

To check that the API is locked down, open the `Api` URL with `/documents` added to the end. It should say "Sign in required".

### Stages

SST deploys to a **stage**, which is a separate copy of the app. By default it uses a personal stage named after your computer's user. That copy is for testing: `bun run remove` deletes it, uploaded files included.

For the real app, use a `production` stage: `bunx sst deploy --stage production`. It needs its own secrets (`--stage production` on each `sst secret set`). Production is protected from accidental removal, and its data is kept even if the app is removed.

## Troubleshooting

### AWS region

This AWS account was created with AWS's simplified sign-up ("the new AWS experience"). Its built-in rules allow services like Lambda, S3 and Parameter Store **only in the region chosen at sign-up, us-east-2**. In us-east-1 only global services such as CloudFront and IAM are allowed. That's why `sst.config.ts` pins `us-east-2`, and why the database lives there too. The rules are listed in [AWS's policies for this account type](https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html).

An error like `AccessDeniedException … with an explicit deny in a service control policy` almost always means something is pointed at the wrong region.

### Don't enable IAM Identity Center

The AWS console may suggest IAM Identity Center for command-line access. On this account type, enabling it permanently converts the account into a full organization management account ("Confirm activation … This action is irreversible"). The project doesn't need it. Use `aws login` as described above.

### "Sign in required" while signed in

The local API terminal prints a line for every request, such as `GET /documents (with token) -> 401`, and the reason for any rejected sign-in, such as `Sign-in token rejected: …`.

- **`(no token)`:** the browser isn't sending the sign-in. Sign out and back in.
- **`Sign-in token rejected`:** usually the two Clerk keys come from different Clerk apps, or the computer's clock is off. Clerk's tokens only last 60 seconds.
- **Nothing printed:** another program may be answering on port 3000. Check with `lsof -nP -iTCP:3000 -sTCP:LISTEN`.

After changing a key, stop `bun run dev` with Ctrl+C and start it again. Keys are only read at startup.
