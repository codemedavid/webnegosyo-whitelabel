# Admin login improvements (2026-12-15)

Changes to how restaurant owners and staff sign in to their store admin. Forgot password is
held back (see 1); this release ships 2, 3 and 4.

## 1. Forgot password: held back from this release

The owner asked to run QA first and leave forgot password out for now (2026-12-16): real reset
emails need Supabase email settings (template, redirect URLs, SMTP) before restaurants can get
them. The full feature (web pages, app screen, API, tests, security notes and the Supabase
settings list) is kept on branch `feat/admin-forgot-password` to bring back later. This release
has no "Forgot password?" link and no reset routes.

## 2. Not-authorized message and signed-in redirect

The middleware sent refused accounts to `?unauthorized=1`, but the page only read
`?error=unauthorized`, so no message showed. The page now reads both (a test reads the middleware
and layout so the two cannot drift again). A visitor already signed in with access to the store goes
straight to the admin (or the safe `redirect`), unless the notice is up.

## 3. Branded login page

Store logo (or its initial on the brand colour), "Sign in to <store>", the sign-in button in the
store's brand colour with contrast-checked text, and plain help for staff in place of "contact the
platform administrator".

## 4. Desktop POS branch scope

The desktop now reads `app_users.outlet_id`. A branch-only account sees, hears and auto-prints only
its branch's orders (orders with no branch are hidden from it). Owners, superadmins and store-wide
staff see everything, as before.

## Known limits

- A desktop offline cache saved by an older version has no branch, so it shows the whole store until
  the next online sign-in.
- Branch filtering on the desktop is in the app; Convex order reads themselves are not branch-scoped
  (Security follow-up).
- `webnegosyo-desktop/package.json` has been Prettier's package.json since commit 45e555ce
  (2026-06-16); the real one is in a7079c4c. The desktop cannot be built from the repo until it is
  restored.

## QA

Seed: `npx ts-node -P scripts/tsconfig.json -r ./scripts/register-paths.js scripts/seed/admin-login-qa.ts` (staging or local only; `--dry-run`, `--teardown`;
set `QA_LOGIN_PASSWORD` to sign in with the accounts). Accounts and stores match `tests/seeders/admin-login.ts`.

Walk-through:

1. `/qa-login-cafe/login` and `/qa-login-bistro/login` → each shows its own logo or initial, name
   and colour, and no "Forgot password?" link (web and phone app).
2. Bistro owner signs in on `/qa-login-cafe/login` → refused with the new message.
3. Cafe owner signed in, opens `/qa-login-bistro/admin` → Bistro login with "can't open this store".
4. Already signed in as Cafe owner, open `/qa-login-cafe/login` → goes to the admin.
5. `/qa-login-cafe/login/forgot`, `/login/reset` and `/login/confirm` → not found.
6. Desktop POS as `cashier+makati@webnegosyo.test` → only Makati orders, no chime or print for Cebu.
