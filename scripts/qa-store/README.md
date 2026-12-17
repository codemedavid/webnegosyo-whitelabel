# QA stores (your own store to test on)

```bash
npm run qa:store -- create --who <you>    # store + 5 logins + 14 days of orders (~2 min)
npm run qa:store -- info [slug]           # links + logins again
npm run qa:store -- list                  # QA stores in the database
npm run qa:store -- reset [slug]          # destroy + build a fresh one (new slug)
npm run qa:store -- destroy <slug>        # remove store, logins and every row (verified)
npm run qa:store -- destroy --stale 7     # forgotten stores older than 7 days
npm run qa:truth                          # the store's numbers as the owner reads them (RLS)
```

- Writes go to the **shared platform database**. Every write/destroy checks the three marks:
  slug `qa-…`, name `QA · …`, every login `@webnegosyo.test` (`judgeQaStore`).
- Logins + passwords: `.stores/<slug>.json` (gitignored, 0600, this machine only).
- Data: `data.ts` (menu, branches, staff, stock, vouchers, guests with fake `+63 900 000 0xxx` phones, history).
- Built through the production writers (`build.ts`), so a QA store that looks wrong is a real finding.
- How a testing pass uses it: `.claude/skills/qa-full-pass/SKILL.md`.
