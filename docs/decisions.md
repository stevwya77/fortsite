# Decision log

Short records of the bigger choices and why they were made, newest first. When a decision changes, add a new entry rather than editing the old one.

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
