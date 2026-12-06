# VX Design help

The help now lives in the app: **Help** in the top menu (`/help`), one page per topic, and a small **?** next to the
things it explains (hover for the one-sentence summary, click for the page).

All of the wording is in [`apps/web/lib/help.ts`](../../apps/web/lib/help.ts), kept in one place so it can be
translated. Add to it whenever a screen or a word needs explaining:

- give each topic a one-sentence `summary` (it is also the tooltip) and a `body`;
- write button and tab names in `**bold**`, exactly as they appear on screen;
- write for someone who has never designed a board: familiar words, with the technical word in brackets the first time;
- to put a **?** next to something, add `<HelpTip topic="the-topic-id" />` (`components/Help.tsx`).

`apps/web/e2e/help-flow.mjs` opens every topic page, so a broken link between topics fails the test.
