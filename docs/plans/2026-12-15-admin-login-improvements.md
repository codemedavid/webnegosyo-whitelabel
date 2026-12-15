# Admin login improvements (2026-12-15)

Four changes to how restaurant owners and staff sign in to their store admin.

## 1. Forgot password (web and merchant app)

- Web: "Forgot password?" on `/<slug>/login` opens `/<slug>/login/forgot`. The emailed link opens
  `/<slug>/login/confirm`, which spends the token and sends the person to `/<slug>/login/reset`.
- App: "Forgot password?" on the sign-in screen opens `forgot-password`, which calls
  `POST /api/admin-auth/password-reset`. The store is found from the email; the person finishes on
  the web page the email opens, then signs in on the phone.

Security properties:

- Same answer for every well-formed email, and the lookup and send run after the response
  (`after()`), so neither the text nor the timing shows whether an account exists.
- Only `app_users.role = 'admin'` rows of an active store get mail, and only when exactly one row
  matches. A store's page mails only that store's accounts. Superadmin and platform staff never get
  a store reset link (they keep the platform's own recovery).
- Rate limits: 10 requests per IP per 15 minutes, 3 per email per hour (the key is a hash, never the
  address), 10 password changes per IP per 15 minutes.
- The link is single use and expires on the project's OTP expiry (`verifyOtp` with `token_hash`).
  Links work on any device (no PKCE verifier needed).
- Confirm checks the account belongs to that store, then sets a signed httpOnly 15-minute marker
  cookie (`wn_admin_pw_reset`, path `/<slug>/login`). The reset page and action need the session,
  the marker and store membership, so an ordinary signed-in session cannot change the password
  without the current one. The marker is cleared after a change.
- Signing key: `ADMIN_RESET_MARKER_SECRET`, falling back to `SUPABASE_SERVICE_ROLE_KEY`.

### Supabase settings (staging first; live only after the owner's OK)

1. Auth > Email Templates > Reset Password: the link must be
   `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery`
   (the default `{{ .ConfirmationURL }}` uses the PKCE flow, which breaks on another device).
2. Auth > URL Configuration > Redirect URLs: add `<platform origin>/**` (every link uses the
   platform origin, never a custom domain).
3. Auth > Providers > Email: OTP expiry 3600 seconds or less; minimum password length 8 or more;
   turn on the leaked-password check if the plan has it.
4. Auth > Rate Limits: check the email send limit, and set custom SMTP so mail is not limited to
   team members.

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

- Accounts with an empty `app_users.email` get no reset email (fails closed). Check staging with a
  read-only count of `role = 'admin' and email is null`.
- Other signed-in devices stay signed in after a reset (global sign-out is avoided because it ends
  MCP sessions).
- A desktop offline cache saved by an older version has no branch, so it shows the whole store until
  the next online sign-in.
- Branch filtering on the desktop is in the app; Convex order reads themselves are not branch-scoped
  (Security follow-up).
- `webnegosyo-desktop/package.json` has been Prettier's package.json since commit 45e555ce
  (2026-06-16); the real one is in a7079c4c. The desktop cannot be built from the repo until it is
  restored.

## QA

Seed: `npx ts-node -P scripts/tsconfig.json -r ./scripts/register-paths.js scripts/seed/admin-login-qa.ts` (staging or local only; `--dry-run`, `--teardown`,
`--recovery-link=<account>`). Accounts and stores match `tests/seeders/admin-login.ts`.

Walk-through:

1. Bistro owner signs in on `/qa-login-cafe/login` → refused with the new message.
2. Cafe owner on `/qa-login-cafe/login/forgot` → generic message; same message for
   `nobody@webnegosyo.test` and for the Bistro owner's address.
3. `--recovery-link=cafeOwner` → open it → set a new password → lands in the admin. Open the same
   link again → "expired or already used".
4. Open `/qa-login-cafe/login/reset` directly while signed in normally → "This link has expired".
5. Already signed in as Cafe owner, open `/qa-login-cafe/login` → goes to the admin.
6. Phone app: Forgot password? → enter the Cafe owner's address → generic message.
7. Desktop POS as `cashier+makati@webnegosyo.test` → only Makati orders, no chime or print for Cebu.
8. Six fast requests for one address → the fourth is refused with a wait time.
