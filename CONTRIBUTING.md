# Contributing to Kejawab

Please open an issue before sending code. Describe the problem and the change you propose. Use fictional examples, not private documents.

Before we can merge your first pull request, you need to agree to the [Contributor Agreement](CLA.md). You keep the copyright in your work, and you let Ficky Dev license it to others, including under commercial terms. To agree, post the statement from section 9 in your pull request. You only need to do this once for each version of the agreement.

Follow the native Node 22 setup in the [README](README.md) with a separate development database. Install Chromium once with `npx playwright install chromium`.

Keep changes focused. Follow the existing TypeScript style, use Prettier, add tests and include English and Indonesian UI text in `ui/lang.ts`.

Before submitting, run:

```sh
npm run typecheck
npm test
npm run build
npm run e2e
npm run eval
```

Use `npx prettier --check` with the paths of changed code files. The separate answer evaluation sends sample data to your configured AI provider and may cost money.
