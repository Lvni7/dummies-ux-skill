# dummies

**Send twenty AI crash-test dummies through your website before your customers do. Each one has a goal, a phone, a patience and a temper; the site gets a score out of 100.**
A [Claude Code](https://claude.com/claude-code) skill: a local MCP server drives a real Chromium, and every dummy is a Claude Haiku subagent that only sees its own screen.

[![License: MIT](https://img.shields.io/badge/license-MIT-FB1E58.svg)](LICENSE)
![Claude Code skill](https://img.shields.io/badge/Claude%20Code-skill%20%2B%20MCP-FB1E58)
![Node 24+](https://img.shields.io/badge/node-24%2B-FB1E58)
![Playwright](https://img.shields.io/badge/browser-Playwright%20Chromium-FB1E58)

🇫🇷 [Lire en français](README.fr.md)

![The live wall: one lane per goal, each dummy's screen, its last gestures and how its visit ended](assets/overview.png)

You test your site with your own eyes, on your own laptop, knowing where everything is. Your visitors don't: a 72-year-old on a phone at 5 % battery, someone in a hurry on one bar of 4G, a screen-reader user, a wary person who reads the small print before giving a phone number.

**This skill sends them in.** Type `/dummies https://your-site.com`: Claude reads your site, picks 3 to 5 real reasons to visit it (call you, book, find a price, find your opening hours…), casts 20 dummies from fixed profiles, and lets each one visit in a real browser with its own device, network, eyesight, dexterity and patience. You watch them live on a local wall. At the end you get a score out of 100, by goal and by profile, and every step of every visit with its screenshot.

- **Human, not robotic:** at each step a dummy proposes the 2 or 3 gestures that person would really consider, and the tool draws one according to the profile. Small targets make fingers slip, cookie banners get tapped, slow pages cost patience, long pages cost time.
- **Gestures like on a phone:** tap, type, choose in a list, write a date the way you'd say it (« 15 décembre »), scroll what's under the thumb (an open menu, a dialog, the page), jump to the bottom, go back, cancel a call the phone offers.
- **Nothing is ever sent:** every non-GET request is blocked (that's the "would have sent" signal), `tel:` and `mailto:` links are blocked ("would have called"), and so is analytics. Your forms and your inbox stay clean.
- **Measured, not guessed:** a "found it" is checked against the text on the dummy's screen; a call or a form counts only when the browser really tried to send it. A dummy never gets information that is off its screen.
- **Repeatable where it matters:** every run on the included test site finds the same 8 of its 10 hidden problems. The score itself can move by a dozen points between two identical runs (20 dummies is a small crowd: 45 and 45, then 49 and 62 in our last tests), so compare runs by what failed first.
- **A live wall:** one lane per goal, each dummy's screen, who it is (senior, in a hurry, screen reader…), its last three gestures, its frustration, and why it left.

## Install

You need [Claude Code](https://claude.com/claude-code) and Node.js 24 or newer.

```bash
git clone https://github.com/Lvni7/dummies-ux-skill
cd dummies-ux-skill
npm install
npx playwright install chromium
claude
```

The skill, the `dummy` agent and the MCP server live in this folder, so run Claude Code from here. The first time, Claude Code asks whether to enable the project's MCP server `dummies`: accept.

## Use it

```text
/dummies https://your-site.com
/dummies http://localhost:3000             # your dev server
/dummies https://your-site.com --only 5    # a quick run with 5 dummies
```

Claude shows you the goals it chose and how many dummies get each one, and asks "go?". Then it opens the wall (`http://127.0.0.1:4319`) and sends the dummies. A run of 20 takes 2 to 5 minutes.

What you get:

```text
Note 62/100 (orange) · 16/20 ont atteint leur but
Par but : Appeler le garage 7/8 · Trouver le prix d'une vidange 4/5 · Prendre RDV 2/4 · Trouver les horaires du samedi 3/3
Par profil : Seniors 73 · Malvoyant 0 · Pressés 45 · Méfiants 72 · Comparateurs 52 · Ordinateur 88 · Autres 73
```

- **Score of a dummy:** 100 if it reached its goal easily, 90 to 50 if it got there struggling, 0 if it left.
- **Score of the site:** the average, in red below 50, orange below 90, green from 90. Dummies stopped by an anti-bot wall are left out and said so.
- **Everything is in `.dummies/<run>/`:** each dummy's steps (`steps.jsonl`, with its thoughts, the gestures it considered, the one drawn, what happened and its frustration), a screenshot per step, and its result. The casting generated for a site is saved as `.dummies/casting-<host>.json` and reused, so two runs on the same site are comparable.

> **Note:** the wall, the scores and what the tool tells the dummies are in French, because the sites it was built for are French. The dummies speak the language of the site they visit.

## Try it on the test site

A fake garage with 10 hidden problems (a phone number you can't tap, prices only in a PDF, a cookie banner over the booking button, hours only in an image…) comes with the repo:

```bash
node bench/serve.ts        # serves it on http://127.0.0.1:4173
```

Then in Claude Code: `/dummies http://127.0.0.1:4173 --casting bench/casting-garage.json`, and when it's done:

```bash
node bench/check.ts .dummies/<run>              # which of the 10 problems the dummies found
node bench/check.ts .dummies/<run1> .dummies/<run2>   # and the score gap between two runs
```

The problems are listed in [`bench/garage-bidon/PROBLEMS.md`](bench/garage-bidon/PROBLEMS.md).

## Requirements

- **Claude Code**, with access to Claude Haiku: each dummy is a Haiku subagent. A run of 20 dummies uses roughly 400,000 Haiku tokens, plus the main session.
- **Node.js 24+** (the TypeScript runs directly, nothing to build).
- **Chromium from Playwright** (`npx playwright install chromium`, a few hundred MB). The full Chromium is used, so date fields and the browser's own messages show in French; on macOS it follows the system language.
- On a site that isn't local, 20 dummies at most, arriving 10 seconds apart.

## How it works

- **The casting** (`casting/base.json`): 20 fixed profiles (seniors, a screen-reader user, people in a hurry on a slow network, wary people, comparers, desktop users…), each with a device (Pixel 7, iPhone 14, laptop), a network speed, eyesight, dexterity, tech ease, stress, trust, a number of actions and a time budget. The goals read on your site are spread over them in a fixed way.
- **The browser** (`src/fleet.ts`): one Playwright context per dummy, with device emulation, network throttling, blur for low vision, an accessibility tree instead of a screenshot for the screen reader, and every outgoing send blocked.
- **The visit** (`src/run.ts`): the dummy looks at its screen, proposes gestures, the tool draws one, plays it, and tells the dummy what happened in its own world ("your finger slipped: you touched « CGV » instead of « Plan du site »"). Each event (dead tap, slip, slow page, banner, unnamed button, PDF, form error…) adds frustration according to the profile; a visit ends on success, when the dummy leaves, when its actions or its patience run out, or when its frustration reaches 100. Scrolling costs time, not actions.
- **The dummies** (`.claude/agents/dummy.md`): Claude Haiku with four tools only (`look`, `act`, `done`, `leave`). What a site shows is fenced and never taken as an instruction.
- **The wall** (`src/wall.ts`, `src/wall.html`): a page on `127.0.0.1` only, refreshed every second.

**Limits.** Text inside images can't be checked: a dummy that reads it there is believed, and its success is flagged for you to check. The content of iframes (some cookie banners, embedded forms) isn't read. A form that sends from a plain `<div>` doesn't count as sent. Reading a number on screen and dialing it by hand works for French numbers only. A PDF is read once more by a plain GET, so a one-time link may refuse it. Every number above is a starting value, to calibrate.

## For AI agents

If a user gives you this repository's link and asks you to install it:

1. Clone it where the user wants (`git clone https://github.com/Lvni7/dummies-ux-skill`), then in that folder run `npm install` and `npx playwright install chromium`.
2. Check Node with `node --version` (24 or newer).
3. Tell the user to start Claude Code in that folder (`cd dummies-ux-skill && claude`), to accept the `dummies` MCP server when asked, then to type `/dummies <their site's address>`. You can't load the MCP server into an already running session.

To run it yourself, read [`.claude/skills/dummies/SKILL.md`](.claude/skills/dummies/SKILL.md).

## License

[MIT](LICENSE) © Lvni7. Every site you test should be yours or one you're allowed to test.
