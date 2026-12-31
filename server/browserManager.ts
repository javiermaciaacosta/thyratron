import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import type { ServerEvent } from './types.ts';

const BROWSER_APPS = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'];

function findBrowser(): string {
  for (const name of BROWSER_APPS) {
    for (const root of ['/Applications', path.join(os.homedir(), 'Applications')]) {
      const bin = path.join(root, `${name}.app`, 'Contents', 'MacOS', name);
      if (fs.existsSync(bin)) return bin;
    }
  }
  throw new Error(`El navegador del agente necesita uno de estos instalados en Aplicaciones: ${BROWSER_APPS.join(', ')}.`);
}
const PROFILE_DIR = path.join(os.homedir(), '.thyratron', 'browser-profile');
const LIVE_SCREENSHOT_PATH = path.join(os.homedir(), '.thyratron', 'browser-live.png');

export interface BrowserConsoleEntry {
  type: string;
  text: string;
  at: string;
}

export interface BrowserNetworkEntry {
  method: string;
  url: string;
  status: number;
  at: string;
}

export interface BrowserSnapshot {
  url: string;
  title: string;
  headed: boolean;
  tabs: { index: number; url: string; title: string; active: boolean }[];
  elements: { ref: string; tag: string; role: string; text: string; type?: string; placeholder?: string; href?: string }[];
  visibleText: string;
  consoleLogs: BrowserConsoleEntry[];
  networkLogs: BrowserNetworkEntry[];
  screenshotTs: number;
}

export class BrowserManager {
  private context: BrowserContext | null = null;
  private activePage: Page | null = null;
  private headed = false;
  private consoleLogs: BrowserConsoleEntry[] = [];
  private networkLogs: BrowserNetworkEntry[] = [];
  private screenshotTs = 0;
  private emitFn?: (ev: ServerEvent) => void;

  public setEmitter(fn: (ev: ServerEvent) => void) {
    this.emitFn = fn;
  }

  public getLiveScreenshotPath(): string {
    return LIVE_SCREENSHOT_PATH;
  }

  public isRunning(): boolean {
    return this.context !== null;
  }

  private wirePage(page: Page) {
    page.on('console', (msg) => {
      this.consoleLogs.push({
        type: msg.type(),
        text: msg.text().slice(0, 400),
        at: new Date().toISOString(),
      });
      if (this.consoleLogs.length > 80) this.consoleLogs.shift();
    });
    page.on('response', (res) => {
      const req = res.request();
      if (res.status() >= 400 || req.resourceType() === 'fetch' || req.resourceType() === 'xhr') {
        this.networkLogs.push({
          method: req.method(),
          url: res.url().slice(0, 260),
          status: res.status(),
          at: new Date().toISOString(),
        });
        if (this.networkLogs.length > 80) this.networkLogs.shift();
      }
    });
  }

  private async ensurePage(): Promise<Page> {
    if (!this.context) {
      fs.mkdirSync(PROFILE_DIR, { recursive: true });
      const executablePath = findBrowser();
      this.context = await chromium.launchPersistentContext(PROFILE_DIR, {
        executablePath,
        headless: !this.headed,
        viewport: { width: 1280, height: 820 },
        args: ['--disable-blink-features=AutomationControlled'],
      });
      this.context.on('close', () => {
        this.context = null;
        this.activePage = null;
        this.emitState();
      });
      const existing = this.context.pages();
      this.activePage = existing[0] || (await this.context.newPage());
      this.wirePage(this.activePage);
    }
    if (!this.activePage || this.activePage.isClosed()) {
      const pages = this.context.pages().filter((p) => !p.isClosed());
      this.activePage = pages[0] || (await this.context.newPage());
      this.wirePage(this.activePage);
    }
    return this.activePage;
  }

  private async captureLiveShot(page: Page, saveTo?: string) {
    try {
      fs.mkdirSync(path.dirname(LIVE_SCREENSHOT_PATH), { recursive: true });
      await page.screenshot({ path: LIVE_SCREENSHOT_PATH, type: 'png' });
      if (saveTo) {
        fs.mkdirSync(path.dirname(saveTo), { recursive: true });
        fs.copyFileSync(LIVE_SCREENSHOT_PATH, saveTo);
      }
      this.screenshotTs = Date.now();
    } catch {}
  }

  private emitState() {
    this.emitFn?.({
      type: 'browser:updated',
      payload: this.getQuickState(),
    });
  }

  public getQuickState() {
    const pages = this.context ? this.context.pages().filter((p) => !p.isClosed()) : [];
    return {
      running: this.context !== null,
      headed: this.headed,
      url: this.activePage && !this.activePage.isClosed() ? this.activePage.url() : '',
      screenshotTs: this.screenshotTs,
      tabsCount: pages.length,
      consoleLogs: this.consoleLogs.slice(-30),
      networkLogs: this.networkLogs.slice(-30),
    };
  }

  public async setHeaded(headed: boolean): Promise<BrowserSnapshot> {
    const prevUrl = this.activePage && !this.activePage.isClosed() ? this.activePage.url() : '';
    if (this.headed !== headed && this.context) {
      await this.context.close().catch(() => {});
      this.context = null;
      this.activePage = null;
    }
    this.headed = headed;
    const page = await this.ensurePage();
    if (prevUrl && prevUrl !== 'about:blank') {
      await page.goto(prevUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    }
    return this.snapshot();
  }

  public async navigate(url: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    const target = /^(https?|file):\/\//i.test(url) ? url : `https://${url}`;
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(700);
    return this.snapshot();
  }

  public async snapshot(): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    await this.captureLiveShot(page);

    const extracted = await page.evaluate(() => {
      const selector =
        'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [contenteditable="true"]';
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const elements: Array<{
        ref: string;
        tag: string;
        role: string;
        text: string;
        type?: string;
        placeholder?: string;
        href?: string;
      }> = [];

      let idx = 1;
      for (const el of nodes) {
        if (idx > 90) break;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        if (rect.width < 2 || rect.height < 2 || style.visibility === 'hidden' || style.display === 'none') continue;
        const ref = `e${idx++}`;
        el.setAttribute('data-agy-ref', ref);
        const text = (
          el.innerText ||
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          (el as HTMLInputElement).value ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 90);
        elements.push({
          ref,
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role') || el.tagName.toLowerCase(),
          text,
          type: (el as HTMLInputElement).type || undefined,
          placeholder: (el as HTMLInputElement).placeholder || undefined,
          href: (el as HTMLAnchorElement).href ? (el as HTMLAnchorElement).href.slice(0, 120) : undefined,
        });
      }

      const visibleText = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 9000);
      return { elements, visibleText, title: document.title || '' };
    });

    const pages = this.context ? this.context.pages().filter((p) => !p.isClosed()) : [];
    const tabs = await Promise.all(
      pages.map(async (p, index) => ({
        index,
        url: p.url(),
        title: (await p.title().catch(() => '')) || p.url(),
        active: p === page,
      })),
    );

    this.emitState();
    return {
      url: page.url(),
      title: extracted.title,
      headed: this.headed,
      tabs,
      elements: extracted.elements,
      visibleText: extracted.visibleText,
      consoleLogs: this.consoleLogs.slice(-25),
      networkLogs: this.networkLogs.slice(-25),
      screenshotTs: this.screenshotTs,
    };
  }

  private resolveLocator(page: Page, target: string) {
    const trimmed = target.trim();
    if (/^e\d+$/i.test(trimmed)) {
      return page.locator(`[data-agy-ref="${trimmed.toLowerCase()}"]`).first();
    }
    if (trimmed.startsWith('text=')) {
      return page.locator(trimmed).first();
    }
    if (/[#.\[\]>:=]/.test(trimmed)) {
      return page.locator(trimmed).first();
    }
    return page.getByText(trimmed, { exact: false }).first();
  }

  public async click(target: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    const loc = this.resolveLocator(page, target);
    await loc.click({ timeout: 10_000 });
    await page.waitForTimeout(700);
    // If a new tab opened, switch to it automatically
    const pages = this.context?.pages().filter((p) => !p.isClosed()) || [];
    if (pages.length > 0 && pages[pages.length - 1] !== this.activePage) {
      this.activePage = pages[pages.length - 1];
      this.wirePage(this.activePage);
      await this.activePage.waitForLoadState('domcontentloaded').catch(() => {});
    }
    return this.snapshot();
  }

  public async type(target: string, text: string, submit = false): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    const loc = this.resolveLocator(page, target);
    await loc.click({ timeout: 10_000 });
    await loc.fill(text, { timeout: 10_000 }).catch(async () => {
      await loc.pressSequentially(text, { delay: 15 });
    });
    if (submit) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(900);
    } else {
      await page.waitForTimeout(300);
    }
    return this.snapshot();
  }

  public async pressKey(key: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    await page.keyboard.press(key);
    await page.waitForTimeout(500);
    return this.snapshot();
  }

  public async scroll(direction: 'up' | 'down' | 'top' | 'bottom', amount = 650): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    await page.evaluate(
      ({ dir, amt }) => {
        if (dir === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
        else if (dir === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
        else window.scrollBy({ top: dir === 'down' ? amt : -amt, behavior: 'instant' });
      },
      { dir: direction, amt: amount },
    );
    await page.waitForTimeout(350);
    return this.snapshot();
  }

  public async evaluate(script: string): Promise<{ result: unknown; snapshot: BrowserSnapshot }> {
    const page = await this.ensurePage();
    const result = await page.evaluate((code) => {
      // eslint-disable-next-line no-eval
      return eval(code);
    }, script);
    const snapshot = await this.snapshot();
    return { result, snapshot };
  }

  public async screenshot(savePath: string, fullPage = false): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    fs.mkdirSync(path.dirname(savePath), { recursive: true });
    await page.screenshot({ path: savePath, fullPage, type: 'png' });
    await this.captureLiveShot(page);
    return this.snapshot();
  }

  public async goBack(): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    await page.goBack({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(400);
    return this.snapshot();
  }

  public async goForward(): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    await page.goForward({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(400);
    return this.snapshot();
  }

  public async switchTab(index: number): Promise<BrowserSnapshot> {
    const pages = this.context?.pages().filter((p) => !p.isClosed()) || [];
    if (index >= 0 && index < pages.length) {
      this.activePage = pages[index];
      await this.activePage.bringToFront().catch(() => {});
    }
    return this.snapshot();
  }

  public async newTab(url?: string): Promise<BrowserSnapshot> {
    await this.ensurePage();
    const page = await this.context!.newPage();
    this.wirePage(page);
    this.activePage = page;
    if (url) {
      const target = /^(https?|file):\/\//i.test(url) ? url : `https://${url}`;
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForTimeout(500);
    }
    return this.snapshot();
  }

  public getLiveScreenshotDataUrl(): string | null {
    try {
      if (!fs.existsSync(LIVE_SCREENSHOT_PATH)) return null;
      const buf = fs.readFileSync(LIVE_SCREENSHOT_PATH);
      return `data:image/png;base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  public async renderHtmlToPng(html: string, outPath: string, width = 1024, height = 1024): Promise<void> {
    const executablePath = findBrowser();
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
      await page.setContent(html, { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(250);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      await page.screenshot({ path: outPath, type: 'png' });
    } finally {
      await browser.close();
    }
  }

  /** Loads a page in a background tab, without touching the one the agent is using. */
  public async fetchHtml(url: string): Promise<string> {
    await this.ensurePage();
    const page = await this.context!.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      return await page.content();
    } finally {
      await page.close().catch(() => {});
    }
  }

  /** Scripts are off: the document may contain text copied from anywhere. */
  public async renderHtmlToPdf(html: string, outPath: string, landscape = false): Promise<void> {
    const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
    try {
      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'networkidle', timeout: 20_000 }).catch(() => {});
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      await page.pdf({
        path: outPath,
        format: 'A4',
        landscape,
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
      });
    } finally {
      await browser.close();
    }
  }

  public async hover(target: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    const loc = this.resolveLocator(page, target);
    await loc.hover({ timeout: 10_000 });
    await page.waitForTimeout(350);
    return this.snapshot();
  }

  public async selectOption(target: string, value: string): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    const loc = this.resolveLocator(page, target);
    await loc.selectOption(value, { timeout: 10_000 }).catch(async () => {
      await loc.selectOption({ label: value }, { timeout: 10_000 });
    });
    await page.waitForTimeout(350);
    return this.snapshot();
  }

  public async waitFor(opts: { text?: string; selector?: string; ms?: number }): Promise<BrowserSnapshot> {
    const page = await this.ensurePage();
    if (opts.text) {
      await page.getByText(opts.text, { exact: false }).first().waitFor({ timeout: 15_000 });
    } else if (opts.selector) {
      await page.locator(opts.selector).first().waitFor({ timeout: 15_000 });
    } else {
      await page.waitForTimeout(Math.max(100, Math.min(10_000, opts.ms || 1500)));
    }
    return this.snapshot();
  }

  public async close() {
    if (this.context) {
      await this.context.close().catch(() => {});
      this.context = null;
      this.activePage = null;
      this.emitState();
    }
  }
}

export const browserManager = new BrowserManager();
