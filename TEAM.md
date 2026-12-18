# Working together (two people, one private repository)

## Ground rules
1. One **private** GitHub repository. Never upload `.env`, keys or customer data.
2. **Nobody pushes straight to `main`.** Every change is a *branch* → *pull request* → *the other person reviews* → *merge*.
3. The **Tests** check must be green before merging.
4. **Production** = what is on `main` (Render deploys it automatically). Only a project owner merges to `main`. The AI Upgrade Centre can only open pull requests; it can never merge.

## Turn the rules on (GitHub, once — about 3 minutes, works on a phone in "Desktop site" mode)
Repository → **Settings → Branches → Add branch ruleset / rule** for `main`:
- Require a pull request before merging (1 approval)
- Require status checks to pass → choose **Tests**
- Block force pushes
Then **Settings → Collaborators** → add the second person.

## Suggested split
| Area | Person A | Person B |
|---|---|---|
| Customer experience | reviews | owns: web app screens, wording, plans page, setup wizard |
| Platform & security | owns: server, sessions, payments, owner centre | reviews |
| Testing | writes tests for what they build | tries every new feature on a phone before merging |
| Releases | co-approves | co-approves |
Swap every few weeks so both people understand everything.

## A normal change
1. Make a branch (GitHub: branch menu → type a name like `plans-page-text` → Create).
2. Make the change (or use the Upgrade Centre, which creates the branch for you).
3. Open a pull request. Fill in the short template.
4. The other person reads the changed files, tests it, then approves.
5. Merge. Render deploys. Check `/health` and the Admin → System page.

## Using AI safely
- Give AI the smallest scope possible (the Upgrade Centre makes you choose files).
- Never paste keys or customer data into any AI chat.
- Read the changed files before approving; "the tests pass" is not the same as "it is right".

## If something breaks
Admin → Upgrade → Version history → **Roll back** (restores only that upgrade's files; customer data is never touched), or on GitHub press **Revert** on the pull request.
