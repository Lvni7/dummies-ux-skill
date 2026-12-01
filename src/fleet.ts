import { readFile, stat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, devices, errors } from 'playwright';
import type { Browser, BrowserContext, Download, Page, Request, Response } from 'playwright';
import type { Candidate, Event, Profile } from './types.ts';
import { NAV_TIMEOUT_MS, NETWORK, SLOW_LOAD_MS } from './physics.ts';
import { PDF_MAX_BYTES, pdfText } from './pdf.ts';
import { fold, inputValue } from './when.ts';

export type Box = { x: number; y: number; w: number; h: number };
// noAlt: an image with no alt attribute at all (alt="" is a decoration); for the tool, never shown to the dummy.
export type El = { id: string; label: string; box: Box; kind: 'link' | 'button' | 'input' | 'other'; noAlt?: true };
export type View = { url: string; shot?: Buffer; text?: string; elements: El[]; words: number;
  flags: Event[]; botWall: boolean; loadMs: number; restored?: true };
// back: what a back gesture did instead of a history step (call: the dial offer closed; first: nothing before; tab: the tab closed).
// point: where the finger really landed (CSS px of the screen), after a slip.
// choices: the options of a list (touched, or written to without a match); picked: the one a type selected;
// format: a date or an hour not understood, the example to give.
export type Effect = { events: Event[]; loadMs: number; targetLabel?: string; hitLabel?: string;
  blocked?: 'call' | 'submit'; scrolled?: false; back?: 'call' | 'first' | 'tab'; newTab?: boolean; bubble?: string; typed?: false; pdf?: { name: string; text: string };
  point?: { x: number; y: number }; choices?: string[]; picked?: string; format?: string };

const ANALYTICS = ['googletagmanager.com', 'google-analytics.com', 'connect.facebook.net', 'plausible.io',
  'hotjar.com', '/_vercel/insights', '/_vercel/speed-insights', 'matomo.js', 'piwik.js', 'matomo.php', 'piwik.php',
  'xiti.com', 'clarity.ms', 'doubleclick.net', 'facebook.com/tr?', 'facebook.com/tr/', 'pixel.wp.com', 'stats.wp.com',
  'frog.wix.com', 'bat.bing.com', 'px.ads.linkedin.com', 'snap.licdn.com', 'analytics.tiktok.com', 'mc.yandex.ru',
  'googleadservices.com', 'static.cloudflareinsights.com', 'cdn.segment.com', 'usefathom.com'];

// A blocked non-GET: a main-frame navigation (a form post) or its resource type (fetch, xhr, ping…).
type Send = { nav: boolean; type: string };
// A main-frame navigation, a new tab's too: its first request comes before its frame (frame() throws).
const main = (r: Request) => { try { return r.isNavigationRequest() && !r.frame().parentFrame(); } catch { return true; } };
type Dummy = { p: Profile; context: BrowserContext; page: Page; elements: El[]; blocked: string[]; sends: Send[];
  calling: boolean; seen?: string }; // calling: the last gesture offered a call; seen: the last address that was not about:blank

const device = (p: Profile) => p.device === 'desktop'
  ? { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } }
  : devices[p.os === 'ios' ? 'iPhone 14' : 'Pixel 7'];
// The screen's size in CSS px: a screenshot's, and the frame of a dummy on the wall.
export const viewport = (p: Profile) => ({ w: device(p).viewport.width, h: device(p).viewport.height });

// What a thumb at the centre of the screen moves: the nearest scroller under it that can still go that way (a menu,
// a dialog, a list, inside an open shadow root or around a <slot> too), else the page; never a page the site locked
// (hidden or clip). The page's overflow is html's, or body's when html's is visible (CSS propagation).
function swipe(dir: 'down' | 'up' | 'bottom' | 'top'): boolean {
  const down = dir === 'down' || dir === 'bottom', root = document.scrollingElement ?? document.documentElement;
  const flow = (e: Element | null) => (e ? getComputedStyle(e).overflowY : 'visible'), html = flow(document.documentElement);
  const shut = (v: string) => v === 'hidden' || v === 'clip';
  const locked = shut(html) || (html === 'visible' && shut(flow(document.body)));
  const can = (e: Element) => (e === root ? !locked : /auto|scroll|overlay/.test(getComputedStyle(e).overflowY))
    && (down ? e.scrollTop + e.clientHeight < e.scrollHeight - 1 : e.scrollTop > 0);
  const cx = innerWidth / 2, cy = innerHeight / 2;
  let e: Element | null = document.elementFromPoint(cx, cy);
  while (e?.shadowRoot) { // elementFromPoint stops at the host
    const d = e.shadowRoot.elementFromPoint(cx, cy);
    if (!d || d === e) break;
    e = d;
  }
  while (e && e !== root && !can(e)) e = e.assignedSlot ?? e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null);
  const box = e && can(e) ? e : root;
  if (box === root && locked) return false;
  const before = box.scrollTop, page = box === root ? innerHeight : box.clientHeight;
  const top = dir === 'bottom' ? box.scrollHeight : dir === 'top' ? 0 : before + (down ? 0.8 : -0.8) * page;
  box.scrollTo({ top, behavior: 'instant' });
  return box.scrollTop !== before;
}

export class Fleet {
  private browser?: Browser;
  private dummies = new Map<string, Dummy>();
  private headless: boolean;
  constructor(opts: { headless: boolean }) { this.headless = opts.headless; }

  // The full Chromium, not the headless shell: its date fields and bubbles follow the language (« 15/12/2026 »).
  // ponytail: on macOS it follows the system language and ignores --lang; upgrade: none, Playwright refuses -AppleLanguages.
  async start(): Promise<void> { this.browser = await chromium.launch({ headless: this.headless, channel: 'chromium', args: ['--lang=fr-FR'] }); }
  async close(): Promise<void> { await this.browser?.close(); }

  async open(p: Profile, url: string): Promise<View> {
    await this.dummies.get(p.id)?.context.close().catch(() => {}); // a retry after a failed open starts clean
    const context = await this.browser!.newContext({ ...device(p), locale: 'fr-FR', timezoneId: 'Europe/Paris',
      serviceWorkers: 'block' }); // a service worker's requests would slip past context.route
    const blocked: string[] = [], sends: Send[] = [];
    // ponytail: blocking every non-GET breaks sites that read through POST; accepted, safety first.
    await context.route('**/*', (route) => {
      const r = route.request(), u = r.url();
      const hit = r.method() !== 'GET' ? `${r.method()} ${u}` : ANALYTICS.some((a) => u.includes(a)) ? u : '';
      if (!hit) return route.continue();
      blocked.push(hit);
      if (r.method() !== 'GET') sends.push({ nav: main(r), type: r.resourceType() });
      return route.abort('aborted'); // 'aborted' leaves the current page in place instead of an error page
    });
    // Never connects: the page's WebSocket is closed before anything reaches the server.
    await context.routeWebSocket(() => true, (ws) => { blocked.push('WS ' + ws.url()); return ws.close(); });
    // A tel:/mailto: click never dials: init() cancels it in the page and reports the link here.
    await context.exposeBinding('__dummiesBlock', (_source, href: string) => { blocked.push(href); });
    await context.addInitScript(init);
    const d: Dummy = { p, context, page: await context.newPage(), elements: [], blocked, sends, calling: false };
    await this.setup(d, d.page);
    this.dummies.set(p.id, d);
    const t0 = Date.now();
    let loadMs = NAV_TIMEOUT_MS;
    try {
      await d.page.goto(url, { timeout: NAV_TIMEOUT_MS });
      loadMs = Date.now() - t0;
    } catch (e) {
      if (!(e instanceof errors.TimeoutError)) throw e;
      await stopLoading(d.page);
    }
    return this.view(d, loadMs);
  }

  look(dummyId: string): Promise<View> { return this.view(this.dummy(dummyId), 0); }

  // One line per text on screen: a number never runs into its neighbour's (two table cells stay two numbers).
  async visibleText(dummyId: string): Promise<string> { return (await screenText(this.dummy(dummyId).page)).lines.join('\n'); }

  // One gesture on the screen of the last view, then what really happened to the person.
  async perform(dummyId: string, c: Candidate, misTap: boolean): Promise<Effect> {
    const d = this.dummy(dummyId), page = d.page, events: Event[] = [], eff: Effect = { events, loadMs: 0 };
    const calling = d.calling; d.calling = false;
    if (c.action === 'back' && calling) return { events, loadMs: 0, back: 'call' }; // the offer closes, the page stays
    const t = d.elements.find((e) => e.id === c.target), hand = c.action === 'tap' || c.action === 'type';
    if (hand && !t) throw new Error(`élément inconnu : ${c.target}`);
    if (t) eff.targetLabel = t.label;
    const url0 = page.url(), n0 = d.blocked.length, m0 = d.sends.length, s0 = await counters(page);
    const lines0 = hand ? (await screenText(page)).lines : [];

    // What the gesture sets off: a navigation, a download, a new tab.
    let navT0 = 0, navMs = -1, pdf = '', popup: Page | undefined, popT0 = 0, popMs = -1, ready = Promise.resolve();
    let submit = false, file = { name: '', bytes: Promise.resolve(Buffer.alloc(0)) };
    const ended = () => { if (navT0 && navMs < 0) navMs = Date.now() - navT0; };
    const onRequest = (r: Request) => { if (main(r) && !navT0) navT0 = Date.now(); };
    const onFailed = (r: Request) => { if (main(r)) ended(); };
    // The viewer shows the PDF, in the page or in a new tab: the response's body is the viewer's own page, so the PDF
    // is read again with a GET (a download, when there is one, wins).
    const onResponse = (r: Response) => {
      if (pdf || !main(r.request()) || !r.headers()['content-type']?.includes('application/pdf')) return;
      pdf = r.url();
      file = { name: fileName(pdf), bytes: fetched(d, pdf, url0) };
    };
    // A PDF sent as an attachment becomes a download, read like the phone would open it.
    const onDownload = (dl: Download) => { pdf = dl.url(); ended(); file = { name: dl.suggestedFilename(), bytes: downloaded(dl) }; };
    const onPage = (p: Page) => {
      if (popup) return;
      popup = p; popT0 = Date.now();
      ready = this.setup(d, p).catch(() => {}); // a popup that closes itself while being throttled
      p.on('download', onDownload);
      p.waitForLoadState('load', { timeout: NAV_TIMEOUT_MS }).then(() => { popMs = Date.now() - popT0; }, () => {});
    };
    page.on('request', onRequest).on('requestfailed', onFailed).on('load', ended).on('download', onDownload);
    d.context.on('page', onPage).on('response', onResponse);
    try {
      if (c.action === 'tap') {
        // The box of the last view, stale on purpose: if the page moved, the finger lands elsewhere.
        let box = t!.box;
        const mid = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2];
        if (misTap) {
          events.push('mis_tap');
          const [tx, ty] = mid(box), dist = (e: El) => { const [x, y] = mid(e.box); return Math.hypot(x - tx, y - ty); };
          box = d.elements.filter((e) => e !== t).sort((a, b) => dist(a) - dist(b))[0]?.box ?? { ...box, y: box.y + box.h };
        }
        const [x, y] = mid(box), hit = await page.evaluate(hitTest, { x, y, target: t!.id });
        eff.point = { x, y };
        if (hit.overlay) events.push('overlay');
        submit = hit.submit;
        if (hit.choices) eff.choices = hit.choices;
        eff.hitLabel = d.elements.find((e) => e.id === hit.id)?.label ?? hit.text;
        if (d.p.device === 'desktop') await page.mouse.click(x, y);
        else await page.touchscreen.tap(x, y);
      } else if (c.action === 'type') {
        // A field re-rendered since the view is gone: nothing is typed.
        const field = page.locator(`[data-dummy-id="${t!.id}"]`), text = c.text ?? '', slow = { timeout: 2000 };
        try {
          const f = await field.evaluate((e) => {
            const o = e instanceof HTMLSelectElement ? [...e.options] : [];
            return { type: String((e as HTMLInputElement).type ?? ''), choices: o.map((x) => x.text.trim()), off: o.map((x) => x.matches(':disabled')) };
          }, undefined, slow);
          if (f.type.startsWith('select')) {
            // A disabled choice, and a blank text, never match.
            const w = fold(text), all = f.choices.map((o, i) => (f.off[i] ? '' : fold(o)));
            const part = all.flatMap((o, i) => (w && o.includes(w) ? [i] : []));
            const i = w && all.includes(w) ? all.indexOf(w) : part.length === 1 ? part[0] : -1;
            if (i < 0) eff.choices = f.choices;
            else { await field.selectOption({ index: i }, slow); eff.picked = f.choices[i]; }
          } else if (f.type === 'date' || f.type === 'time' || f.type === 'datetime-local') {
            const v = inputValue(f.type, text);
            if (v) await field.fill(v, slow);
            else eff.format = { date: '15/12/2026', time: '14h30', 'datetime-local': '15/12/2026 14h30' }[f.type];
          } else await field.pressSequentially(text, slow);
        } catch (e) { if (e instanceof errors.TimeoutError) { eff.typed = false; return eff; } throw e; }
      }
      else if (c.action === 'scroll') { if (!await page.evaluate(swipe, c.direction ?? 'down')) eff.scrolled = false; }
      else {
        // A new page's first history entry is about:blank: going back there is not going back. A phone then closes a tab or does nothing.
        const cdp = await d.context.newCDPSession(page);
        const h = await cdp.send('Page.getNavigationHistory').finally(() => cdp.detach().catch(() => {}));
        const before = h.entries[h.currentIndex - 1];
        if (before && before.url !== 'about:blank') await page.evaluate(() => history.back());
        else if (d.context.pages().length > 1) {
          await page.close();
          d.page = d.context.pages().at(-1)!;
          return { ...eff, back: 'tab' };
        } else return { ...eff, back: 'first' };
      }

      await sleep(1000); // a gesture with no effect within 1 s is dead
      // A navigation the gesture started: wait like a person, stop at NAV_TIMEOUT_MS so the next look never hangs.
      while (navT0 && navMs < 0 && Date.now() - navT0 < NAV_TIMEOUT_MS) await sleep(50);
      if (navT0 && navMs < 0) { await stopLoading(page); ended(); }
      if (navT0) eff.loadMs = navMs;
      while (popup && !popup.isClosed() && popMs < 0 && !pdf && Date.now() - popT0 < NAV_TIMEOUT_MS) await sleep(50);
      await ready;
      // A PDF in a new tab: the tab is closed, the PDF is read on the page it came from (a download's blank tab never paints).
      if (popup && pdf) await popup.close();
      if (popup && !popup.isClosed()) {
        if (popMs < 0) { await stopLoading(popup).catch(() => {}); popMs = Date.now() - popT0; } // it may close meanwhile
        eff.loadMs = popMs;
      }
    } finally {
      page.off('request', onRequest).off('requestfailed', onFailed).off('load', ended).off('download', onDownload);
      popup?.off('download', onDownload);
      d.context.off('page', onPage).off('response', onResponse);
    }

    if (pdf) {
      events.push('pdf');
      eff.pdf = { name: file.name, text: pdfText(await file.bytes) };
      if (page.url() === pdf) await page.goBack({ timeout: NAV_TIMEOUT_MS }).catch(() => stopLoading(page));
    }
    if (popup && !popup.isClosed()) { d.page = popup; eff.newTab = true; } // a tab that closed itself is ignored
    if (eff.loadMs > SLOW_LOAD_MS) events.push('slow_load');
    // Sent = a form post, or a fetch/xhr from a tap on a submit control: never a ping, a beacon, a consent or a tracker.
    // ponytail: an SPA that sends from a plain <div> or a type=button never counts as sent.
    if (d.blocked.slice(n0).some((b) => /^(tel|mailto):/i.test(b))) eff.blocked = 'call';
    else if (d.sends.slice(m0).some((x) => x.nav || (submit && (x.type === 'fetch' || x.type === 'xhr')))) eff.blocked = 'submit';
    const s1 = await counters(page), same = s1.doc === s0.doc;
    // Shifts since the last view (what the person saw is stale) or during the gesture, on the page that was tapped:
    // only a tap lands where the page moved, and it counts only when the finger missed its target.
    if (c.action === 'tap' && (same ? s1.shift : s0.shift) > 0.05 && eff.hitLabel !== eff.targetLabel) events.push('layout_shift');
    // The browser's own bubble on a field the form refused: a normal message, told but never charged.
    if (same && s1.bubble) eff.bubble = s1.bubble;
    const bare = (u: string) => u.replace(/#.*/, ''); // a hash-only change shows nothing
    if (c.action === 'tap' && same && bare(page.url()) === bare(url0) && s1.changes === s0.changes && !navT0 && !popup
      && !pdf && !eff.blocked && !eff.bubble) events.push('dead_click');
    // Same page only: nothing reaches a server, so a form error is always the page's own script.
    if (hand && same) {
      const old = new Set(lines0);
      const error = (l: string) => !old.has(l) && /erreur|invalide|error|invalid/i.test(l);
      if ((await screenText(page)).lines.some(error)) events.push('form_error');
    }
    d.calling = eff.blocked === 'call';
    return eff;
  }

  blocked(dummyId: string): string[] { return this.dummy(dummyId).blocked; }

  private dummy(id: string): Dummy {
    const d = this.dummies.get(id);
    if (!d) throw new Error(`mannequin inconnu : ${id}`);
    if (d.page.isClosed()) d.page = d.context.pages().at(-1) ?? d.page; // a tab that closed itself: back on the last one
    return d;
  }

  // Every page a dummy uses goes through here, popups too.
  private async setup(d: Dummy, page: Page): Promise<void> {
    const n = NETWORK[d.p.network];
    if (n) await (await d.context.newCDPSession(page)).send('Network.emulateNetworkConditions', {
      offline: false, latency: n.latencyMs, downloadThroughput: (n.downloadKbps * 1000) / 8, uploadThroughput: -1 });
  }

  private async view(d: Dummy, loadMs: number): Promise<View> {
    const { p, page } = d, sr = p.vision === 'screenreader';
    // A page gone blank without the dummy asking: back to the last page seen (the tool's own fault, never the person's).
    let restored = false;
    if (page.url() === 'about:blank' && d.seen) {
      restored = true;
      // A history step first: goto would leave about:blank as the entry before, and back would say « first page ».
      await page.goBack({ timeout: NAV_TIMEOUT_MS }).catch(() => null);
      if (page.url() !== d.seen) await page.goto(d.seen, { timeout: NAV_TIMEOUT_MS }).catch(async (e) => {
        if (!(e instanceof errors.TimeoutError)) throw e;
        await stopLoading(page);
      });
    }
    const m = await page.evaluate(measure, { sr, minPx: p.age >= 60 || p.vision === 'low' ? 14 : 12, elements: true });
    d.elements = m.elements;
    // A screen reader hears its text: small print and a banner on top are not its trouble.
    const flags: Event[] = [];
    if (m.tiny && !sr) flags.push('tiny_text');
    if (m.overlay && !sr) flags.push('overlay');
    if (sr && m.elements.some((e) => e.kind !== 'other' && !e.label)) flags.push('unnamed_control');
    const v: View = { url: page.url(), elements: m.elements, words: 0, flags, botWall: m.wall, loadMs, ...(restored && { restored: true as const }) };
    if (v.url !== 'about:blank') d.seen = v.url;
    if (sr) v.text = (await page.locator('body').ariaSnapshot()).slice(0, 4000);
    v.words = (v.text ?? m.text).match(/\S+/g)?.length ?? 0;
    if (!sr) v.shot = await page.screenshot({ scale: 'css', style: p.vision === 'low' ? 'html { filter: blur(1.5px) }' : undefined });
    return v;
  }
}

// A PDF download's bytes; one still coming after NAV_TIMEOUT_MS, or over PDF_MAX_BYTES, is an empty read (pdfText also
// refuses a response body that big); the file is never kept.
async function downloaded(dl: Download): Promise<Buffer> {
  try {
    const f = await Promise.race([dl.path(), sleep(NAV_TIMEOUT_MS, '', { ref: false })]);
    return f && (await stat(f)).size <= PDF_MAX_BYTES ? await readFile(f) : Buffer.alloc(0);
  } catch { return Buffer.alloc(0); } finally { dl.cancel().then(() => dl.delete()).catch(() => {}); }
}

// A PDF the viewer shows, read again with a GET as the dummy's browser would send it (cookies, referer, user agent;
// only non-GET requests are blocked), streamed: past PDF_MAX_BYTES once inflated, an empty read.
// ponytail: a second GET (a one-time link may refuse it); upgrade: CDP Fetch.takeResponseBodyAsStream.
async function fetched(d: Dummy, url: string, referer: string): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    const cookie = (await d.context.cookies(url)).map((c) => `${c.name}=${c.value}`).join('; ');
    const res = await fetch(url, { headers: { referer, 'user-agent': device(d.p).userAgent, ...(cookie && { cookie }) },
      redirect: 'error', signal: AbortSignal.timeout(NAV_TIMEOUT_MS) });
    for await (const c of res.body ?? []) { if ((n += c.length) > PDF_MAX_BYTES) return Buffer.alloc(0); chunks.push(c); }
    return Buffer.concat(chunks);
  } catch { return Buffer.alloc(0); }
}
// The file's name as its address gives it, « %20 » decoded.
function fileName(url: string): string {
  const name = new URL(url).pathname.split('/').pop() ?? '';
  try { return decodeURIComponent(name); } catch { return name; }
}

// A pending navigation blocks evaluate and screenshot: stop it, like a person who gives up waiting.
async function stopLoading(page: Page): Promise<void> {
  const s = await page.context().newCDPSession(page);
  await s.send('Page.stopLoading');
  await s.detach();
}

const screenText = (page: Page) => page.evaluate(measure, { sr: false, minPx: 0, elements: false });
// The counters init() keeps; a page without them (an error page) reads as zero.
const counters = (page: Page) => page.evaluate(() => {
  const s = (window as any).__dummies;
  return { doc: s?.doc ?? 0, shift: s?.shift ?? 0, changes: s?.changes ?? 0, bubble: String(s?.bubble ?? '') };
});

// Runs in every page and popup before the site's own scripts (serialized by Playwright): no outside references.
function init() {
  const s = { doc: Math.random(), shift: 0, changes: 0, seen: new WeakSet<Node>(), bubble: '' };
  (window as any).__dummies = s;
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
      if (!e.hadRecentInput) s.shift += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
  // An effect a person could notice: a node that had not mutated since the last view changes (our own marks aside).
  // ponytail: a node already mutating since the view is ambient (carousel, clock) and ignored, so a real effect on it
  // reads as dead; upgrade: compare what is on screen.
  new MutationObserver((rs) => {
    for (const r of rs) {
      if (r.attributeName === 'data-dummy-id' || s.seen.has(r.target)) continue;
      s.seen.add(r.target);
      s.changes++;
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  // Focus counts only in a text-entry control (Chromium focuses any tapped button or link); a toggle fires input/change.
  const TEXT = 'input:not([type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=image]),'
    + ' textarea, select, [contenteditable]';
  addEventListener('focusin', (e) => { const t = e.composedPath()[0]; if (t instanceof Element && t.matches(TEXT)) s.changes++; }, true);
  for (const type of ['scroll', 'input', 'change']) addEventListener(type, () => { s.changes++; }, true);
  // A refused submit fires `invalid` on each bad field; the bubble shows the first one's message.
  // Chrome's French wording, kept here (init runs in the page): the dummy reads French whatever the system language.
  // ponytail: Chrome's e-mail bubble quotes the value; ours only says it is not valid. Chrome's error pages stay English.
  addEventListener('invalid', (e) => {
    const f = e.target as HTMLInputElement, v = f.validity, kind = f.type;
    s.bubble ||= v.customError ? f.validationMessage
      : v.valueMissing ? (kind === 'checkbox' ? 'Veuillez cocher cette case si vous souhaitez continuer.'
        : kind === 'radio' ? 'Veuillez sélectionner l\'une de ces options.'
        : f.tagName === 'SELECT' ? 'Sélectionnez un élément dans la liste.' : 'Veuillez renseigner ce champ.')
      : v.typeMismatch ? (kind === 'email' ? 'Veuillez saisir une adresse e-mail valide.' : 'Veuillez saisir une URL.')
      : v.patternMismatch ? 'Veuillez respecter le format requis.'
      : v.rangeUnderflow ? `Cette valeur doit être supérieure ou égale à ${f.min}.`
      : v.rangeOverflow ? `Cette valeur doit être inférieure ou égale à ${f.max}.`
      : 'Veuillez saisir une valeur valide.';
  }, true);
  // ponytail: only link clicks; a script setting location = 'tel:…' is not caught.
  addEventListener('click', (e) => {
    const a = e.composedPath().find((n): n is Element => n instanceof Element && n.matches('a[href^="tel:" i], a[href^="mailto:" i]'));
    if (!a) return;
    e.preventDefault();
    (window as any).__dummiesBlock(a.getAttribute('href'));
  }, true);
}

// Runs inside the page: what a finger at (x, y) lands on, and whether a fixed or sticky layer without the target is on top.
function hitTest(o: { x: number; y: number; target: string }) {
  let hit = document.elementFromPoint(o.x, o.y);
  while (hit?.shadowRoot) {
    const d = hit.shadowRoot.elementFromPoint(o.x, o.y);
    if (!d || d === hit) break;
    hit = d;
  }
  const up = (n: Node) => n.parentNode ?? (n as ShadowRoot).host ?? null;
  const find = (root: Document | ShadowRoot): Element | null => root.querySelector(`[data-dummy-id="${o.target}"]`)
    ?? [...root.querySelectorAll('*')].reduce<Element | null>((f, e) => f ?? (e.shadowRoot && find(e.shadowRoot)), null);
  const target = find(document);
  const holds = (a: Node) => { for (let n: Node | null = target; n; n = up(n)) if (n === a) return true; return false; };
  let id: string | undefined, overlay = false, submit = false, choices: string[] | undefined;
  for (let n: Node | null = hit; n; n = up(n)) {
    if (!(n instanceof Element)) continue;
    id ??= n.getAttribute('data-dummy-id') ?? undefined;
    if (n instanceof HTMLSelectElement && !n.disabled) choices ??= [...n.options].map((o) => o.text.trim());
    if (n.matches('button[type=submit i], input[type=submit i], input[type=image i], form button:not([type])')) submit = true;
    const pos = getComputedStyle(n).position;
    if ((pos === 'fixed' || pos === 'sticky') && !holds(n)) overlay = true;
  }
  const own = [...(hit?.childNodes ?? [])].filter((n) => n instanceof Text).map((n) => n.textContent).join(' ')
    .replace(/\s+/g, ' ').trim();
  return { id, overlay, submit, choices, text: own.slice(0, 40) || (hit?.localName ?? '') };
}

// Runs inside the page (serialized by Playwright): no outside references.
function measure(o: { sr: boolean; minPx: number; elements: boolean }) {
  const vw = innerWidth, vh = innerHeight;
  const clip = (r: DOMRect) => {
    const x = Math.max(r.left, 0), y = Math.max(r.top, 0), w = Math.min(r.right, vw) - x, h = Math.min(r.bottom, vh) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  };
  // Topmost element at the center of a box, down into open shadow roots (elementFromPoint stops at the host).
  const center = (b: Box) => {
    const x = b.x + b.w / 2, y = b.y + b.h / 2;
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const d = hit.shadowRoot.elementFromPoint(x, y);
      if (!d || d === hit) break;
      hit = d;
    }
    return hit;
  };
  // a contains b, across open shadow roots.
  const inside = (a: Node, b: Node | null) => {
    for (let n = b; n; n = n.parentNode ?? (n as ShadowRoot).host) if (n === a) return true;
    return false;
  };
  const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const clean = (s?: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

  // Every element and text node in DOM order, open shadow roots included (cookie banners such as Axeptio live there).
  // ponytail: iframe contents are not read (a cross-origin consent frame shows in the shot, its buttons are not listed);
  // upgrade: collect per frame.
  const els: HTMLElement[] = [], nodes: Text[] = [];
  const walk = (root: Node) => {
    for (let n = root.firstChild; n; n = n.nextSibling) {
      if (n instanceof Text) nodes.push(n);
      else if (n instanceof Element) { els.push(n as HTMLElement); if (n.shadowRoot) walk(n.shadowRoot); walk(n); }
    }
  };
  walk(document.body ?? document.documentElement);

  // Text a person sees on this screen: in the viewport, not hidden, not under something else.
  const texts: string[] = [];
  let tiny = false;
  const range = document.createRange();
  for (const n of nodes) {
    const t = clean(n.textContent), el = n.parentElement;
    if (!t || !el || !shown(el)) continue;
    range.selectNodeContents(n);
    const b = clip(range.getBoundingClientRect()), hit = b && center(b);
    if (!hit || !(inside(el, hit) || inside(hit, el))) continue;
    texts.push(t);
    if (parseFloat(getComputedStyle(el).fontSize) < o.minPx) tiny = true;
  }
  const text = texts.join(' ');
  const elements: El[] = [];
  let overlay = false;
  if (!o.elements) return { text, lines: texts, tiny, elements, overlay, wall: false };
  const since = (window as any).__dummies;
  if (since) { since.shift = 0; since.seen = new WeakSet(); since.bubble = ''; } // shifts, ambient nodes, bubble: from this view on

  const INTERACTIVE = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link]';
  for (const e of els) {
    e.removeAttribute('data-dummy-id');
    const pos = getComputedStyle(e).position, stuck = pos === 'fixed' || pos === 'sticky';
    const inter = e.matches(INTERACTIVE), img = e instanceof HTMLImageElement;
    // ponytail: plain text targets capped at 40 chars to keep the element list short (tokens); raise if dummies miss taps.
    const own = !inter && !img && !e.firstElementChild ? clean(e.textContent) : '';
    const other = !inter && (img || (own.length > 0 && own.length <= 40)) && !e.closest(INTERACTIVE);
    if ((!inter && !other && !stuck) || !shown(e)) continue;
    const b = clip(e.getBoundingClientRect());
    if (!b) continue;
    // Covers = on top at its center, so a fixed background (negative z-index) does not count.
    if (stuck && b.w * b.h >= 0.25 * vw * vh && inside(e, center(b))) overlay = true;
    if (!inter && !other) continue;

    const kind: El['kind'] = !inter ? 'other' : e.matches('a, [role=link]') ? 'link'
      : e.matches('input, select, textarea') && !e.matches('[type=submit], [type=button], [type=reset], [type=image]')
        ? 'input' : 'button';
    const f = e as HTMLInputElement;
    const txt = clean(e instanceof HTMLInputElement ? (kind === 'button' ? f.value : '') : e.innerText);
    // A list inside its label: the label's text without the list's own options.
    const own1 = (l: HTMLLabelElement) => { const c = l.cloneNode(true) as HTMLElement; c.querySelectorAll('select').forEach((x) => x.remove()); return c.textContent; };
    const labelText = clean([...(f.labels ?? [])].map((l) => (e instanceof HTMLSelectElement ? own1(l) : l.innerText)).join(' '));
    let label: string;
    if (img) label = clean(f.getAttribute('alt')) || (o.sr ? '' : '[image]');
    else if (kind === 'other') label = own;
    else if (o.sr) {
      const by = clean(e.getAttribute('aria-labelledby')?.split(/\s+/).map((i) => (e.getRootNode() as Document).getElementById(i)?.textContent).join(' '));
      label = clean(e.getAttribute('aria-label')) || by || (kind === 'input' ? labelText : txt)
        || clean(e.querySelector('img')?.getAttribute('alt')) || clean(e.getAttribute('title')) || clean(f.getAttribute('placeholder'));
    } else if (kind === 'input') {
      const name = clean(f.getAttribute('placeholder')) || labelText;
      const what = e instanceof HTMLSelectElement ? 'liste' : ({ date: 'date', time: 'heure', 'datetime-local': 'date et heure' } as Record<string, string>)[f.type] ?? 'champ';
      label = name ? `[${what} : ${name}]` : `[${what}]`;
    } else label = txt || '[icône]';
    if (o.sr && img && !label) continue; // an image without alt does not exist for a screen reader

    const id = 'e' + (elements.length + 1);
    e.setAttribute('data-dummy-id', id);
    const el: El = { id, label, kind, box: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) } };
    if (img && !e.hasAttribute('alt')) el.noAlt = true;
    elements.push(el);
  }
  // A wall: a challenge's exact title (a shop may be called "Un instant beauté"), or its phrase in the text of a
  // near-empty screen; a challenge frame only when on screen (never the invisible reCAPTCHA badge, a hidden frame,
  // a checkbox, a Turnstile widget).
  const TITLE = /^\s*(Just a moment|Un instant)(\.\.\.|…)?\s*$|^Attention (Required|requise)\s?! \|/;
  const PHRASE = /Attention Required|Verify you are human|Vérifiez que vous êtes humain|Vérification que vous êtes humain|Attention requise/;
  const CHALLENGE = 'iframe[src*="/recaptcha/api2/bframe"], iframe[src*="/recaptcha/enterprise/bframe"],'
    + ' iframe[src*="hcaptcha"][src*="frame=challenge"]';
  const wall = TITLE.test(document.title) || !!document.getElementById('challenge-form')
    || els.some((e) => e.matches(CHALLENGE) && shown(e) && !!clip(e.getBoundingClientRect()))
    || (PHRASE.test(text) && (text.match(/\S+/g)?.length ?? 0) < 50);
  return { text, lines: texts, tiny, elements, overlay, wall };
}
