import { launchContext } from './src/browser.js';
import { authenticator } from 'otplib';
import chalk from 'chalk';
import path from 'path';
import { existsSync, writeFileSync } from 'fs';
import { resolve, jsonDb, datetime, filenamify, prompt, notify, html_game_list, handleSIGINT } from './src/util.js';
import { cfg } from './src/config.js';

const screenshot = (...a) => resolve(cfg.dir.screenshots, 'epic-games', ...a);

const URL_CLAIM = 'https://store.epicgames.com/en-US/free-games';
// The session has to be checked on a page of the new storefront: the legacy free-games page
// only knows the store token, while the new storefront (egs-v2) needs the accounts session.
// Both can be valid at the same time - that's why the store could report "signed in" and the
// product page an anonymous user.
const URL_SESSION = 'https://store.epicgames.com/en-US/';
const URL_LOGIN = target => `https://www.epicgames.com/id/login?lang=en-US&noHostRedirect=true&redirectUrl=${target}`;
// The store's OAuth client id. The store marks the client with EPIC_AUTH_SKIP_<client id> once
// its silent login failed - as long as that cookie is there, it renders the anonymous view.
const STORE_CLIENT_ID = '875a3b57d3a640a6b7f9b4e883463ab4';
const SKIP_COOKIE = `EPIC_AUTH_SKIP_${STORE_CLIENT_ID}`;
// The purchase CTA button of a product page. Epic replaced the old storefront with a new
// design system (egs-v2) which dropped the `data-testid` attributes, so the button can
// only be found by its CSS module class name now. Support both variants of the store.
const PURCHASE_CTA = 'button[data-testid="purchase-cta-button"], button[class*="sidebarBuyButton"]';
// The checkout is embedded in an iframe - the container id may differ between store designs.
const CHECKOUT_IFRAME = '#webPurchaseContainer iframe, iframe[src*="checkout"], iframe[name*="checkout" i]';
// This script always opens a visible browser - needed to solve captchas and to log in manually.
const BROWSER_HEADLESS = false;
const lavender = chalk.hex('#b57edc'); // color for game names
const pastelGreen = chalk.hex('#77dd77'); // color for "already in library" messages
const pastelBlue = chalk.hex('#add8e6'); // color for URLs

console.log(datetime(), 'started checking epic-games');

const db = await jsonDb('epic-games.json', {});

if (cfg.time) console.time('startup');

// https://playwright.dev/docs/auth#multi-factor-authentication
const context = await launchContext(cfg, {
  channel: 'chrome',
  args: [
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=gl-egl',
  ],
  headless: BROWSER_HEADLESS,
  viewport: null,
  locale: 'en-US', // ignore OS locale to be sure to have english text for locators
  recordVideo: cfg.record ? { dir: 'data/record/', size: { width: cfg.width, height: cfg.height } } : undefined, // will record a .webm video for each page navigated; without size, video would be scaled down to fit 800x800
  recordHar: cfg.record ? { path: `data/record/eg-${filenamify(datetime())}.har` } : undefined, // will record a HAR file with network requests and responses; can be imported in Chrome devtools
  handleSIGINT: false, // have to handle ourselves and call context.close(), otherwise recordings from above won't be saved
});

handleSIGINT(context);

if (!cfg.debug) context.setDefaultTimeout(cfg.timeout);

const page = context.pages().length ? context.pages()[0] : await context.newPage(); // should always exist
await page.setViewportSize({ width: cfg.width, height: cfg.height }); // TODO workaround for https://github.com/vogler/free-games-claimer/issues/277 until Playwright fixes it

// some debug info about the page (screen dimensions, user agent, platform)
// eslint-disable-next-line no-undef
if (cfg.debug) console.debug(await page.evaluate(() => [(({ width, height, availWidth, availHeight }) => ({ width, height, availWidth, availHeight }))(window.screen), navigator.userAgent, navigator.platform, navigator.vendor])); // deconstruct screen needed since `window.screen` prints {}, `window.screen.toString()` '[object Screen]', and can't use some pick function without defining it on `page`
if (cfg.debug_network) {
  // const filter = _ => true;
  const filter = r => r.url().includes('store.epicgames.com');
  page.on('request', request => filter(request) && console.log('>>', request.method(), request.url()));
  page.on('response', response => filter(response) && console.log('<<', response.status(), response.url()));
}

const notify_games = [];
let user;
let session_restores = 0; // how often the session was restored in this run
const MAX_SESSION_RESTORES = 3; // don't loop endlessly if the session can't be restored
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;

try {
  await context.addCookies([
    { name: 'OptanonAlertBoxClosed', value: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(), domain: '.epicgames.com', path: '/' }, // Accept cookies to get rid of banner to save space on screen. Set accept time to 5 days ago.
    { name: 'HasAcceptedAgeGates', value: 'USK:9007199254740991,general:18,EPIC SUGGESTED RATING:18', domain: 'store.epicgames.com', path: '/' }, // gets rid of 'To continue, please provide your date of birth', https://github.com/vogler/free-games-claimer/issues/275, USK number doesn't seem to matter, cookie from 'Fallout 3: Game of the Year Edition'
    { name: 'egs_age_gate_dob', value: '1990-01-01', domain: 'store.epicgames.com', path: '/' }, // the new storefront uses its own age gate cookie, the date of birth has to be old enough for the game's age rating (e.g. 'Mature 17+')
  ]);

  if (cfg.time) console.timeEnd('startup');
  if (cfg.time) console.time('login');
  // page.click('button:has-text("Accept All Cookies")').catch(_ => { }); // Not needed anymore since we set the cookie above. Clicking this did not always work since the message was animated in too slowly.

  // The store answers with a Cloudflare security check ("Just a moment...") for browsers it
  // doesn't like - e.g. headless ones. Nothing can be claimed in that case.
  const isSecurityCheck = async () => {
    try {
      return await page.title() == 'Just a moment...';
    } catch {
      return false;
    }
  };

  // Checks the login state of the storefront. `page.evaluate` is used instead of a locator,
  // because a missing `egs-navigation` element would make the locator wait for the timeout.
  const isLoggedIn = async () => {
    try {
      // eslint-disable-next-line no-undef
      return await page.evaluate(() => document.querySelector('egs-navigation')?.getAttribute('isloggedin') == 'true');
    } catch {
      return false; // the page is navigating
    }
  };

  // Waits for the storefront to finish its silent login round-trip (which restores the
  // account session on a product page) and returns whether the account is logged in.
  const waitForLogin = async (timeout = 15000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await isLoggedIn()) return true;
      await page.waitForTimeout(500);
    }
    return false;
  };

  // Removes a single cookie. `clearCookies` would remove all cookies of the browser context,
  // so the cookie is overwritten with an expiry in the past instead.
  const removeCookie = async (name, domain) => {
    try {
      await context.addCookies([{ name, value: 'x', domain, path: '/', expires: Math.floor(Date.now() / 1000) - 3600 }]);
    } catch (error) {
      console.error('Could not remove the cookie', name, error.message);
    }
  };

  // Checks if a masked email like "l***2@live.com" belongs to the given email address.
  const isMaskedEmailOf = (masked, email) => {
    const [maskedLocal, maskedDomain] = masked.split('@');
    const [local, domain] = email.split('@');
    if (!maskedDomain || !domain || maskedDomain.toLowerCase() != domain.toLowerCase()) return false;
    const m = maskedLocal.toLowerCase(), e = local.toLowerCase();
    if (!m.replace(/\*/g, '')) return false; // the address is masked completely
    if (m.length == e.length) {
      // same length: the visible characters have to be at the same position
      return [...m].every((char, i) => char == '*' || char == e[i]);
    }
    // different length: the visible characters have to appear in the same order
    let pos = 0;
    for (const char of m.replace(/\*/g, '')) {
      pos = e.indexOf(char, pos);
      if (pos < 0) return false;
      pos++;
    }
    return true;
  };

  // Checks if the browser is on the given page. Epic redirects to the target with a different
  // locale prefix and query parameters (e.g. /en-US/free-games -> /free-games?lang=en-US),
  // so the page slug is compared.
  const isTargetUrl = (url, target) => {
    const slug = pathname => pathname.split('/').filter(Boolean).pop();
    return slug(url.pathname) == slug(new URL(target).pathname);
  };

  // Selects the remembered account on the "Welcome back" screen of the accounts portal.
  // Returns true if an account was selected (and the login was started).
  const selectRememberedAccount = async target => {
    const accounts = page.locator('[role="button"][data-account-id]');
    // the account list is rendered by the portal a moment after the page loaded
    const appeared = await accounts.first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false);
    if (!appeared) return false;
    const list = await accounts.evaluateAll(els => els.map(e => ({
      id: e.getAttribute('data-account-id'),
      label: e.getAttribute('aria-label') || '',
      text: (e.innerText || '').trim().replace(/\s+/g, ' '),
    })));
    console.log(`  Found ${list.length} remembered account(s): ${list.map(a => a.label || a.text).join(', ')} (${elapsed()}).`);
    let index = 0;
    if (list.length > 1) {
      // pick the account of the configured user, otherwise the user has to choose
      const match = cfg.eg_email ? list.findIndex(a => isMaskedEmailOf(a.text.match(/[\w.+-]*@[\w.-]+/)?.[0] || '', cfg.eg_email)) : -1;
      if (match < 0) {
        console.error(cfg.eg_email
          ? '  Could not match a remembered account to the configured email - please log in manually.'
          : '  Several accounts are remembered but no email is configured (EG_EMAIL) - please log in manually.');
        return false;
      }
      index = match;
    }
    const account = list[index];
    console.log(`  Selecting the remembered account "${account.label || account.text}" (${elapsed()}).`);
    await page.locator(`[role="button"][data-account-id="${account.id}"]`).click();
    // the accounts portal logs in and redirects back to the target
    await page.waitForURL(url => isTargetUrl(url, target) || url.href.includes('/auth/callback'), { timeout: cfg.login_timeout }).catch(() => { });
    console.log(`  Logged in, back at ${page.url().slice(0, 80)} (${elapsed()}).`);
    return true;
  };

  // Tries to restore the session without any user interaction:
  //  1. the store skips the silent login once it failed -> remove that marker so it retries
  //  2. the accounts portal remembers the account -> select it on the "Welcome back" screen
  // Returns true if the session is valid afterwards.
  const restoreSession = async target => {
    console.error(`Session expired - trying to restore it (${elapsed()}).`);
    await removeCookie(SKIP_COOKIE, '.store.epicgames.com');
    // the accounts portal knows the account and can log in without any user interaction
    await page.goto(URL_LOGIN(target), { waitUntil: 'domcontentloaded' });
    const selected = await selectRememberedAccount(target);
    // check the session on a page of the new storefront - the legacy free-games page only
    // knows the store token and would report a session that the storefront doesn't accept
    await page.goto(URL_SESSION, { waitUntil: 'domcontentloaded' });
    if (await waitForLogin(10000)) {
      console.log(selected ? `  Session restored with the remembered account (${elapsed()}).` : `  Session restored (${elapsed()}).`);
      return true;
    }
    return false;
  };

  // The age gate ("Enter your date of birth") is a modal that covers the whole page and
  // blocks the purchase button. The `egs_age_gate_dob` cookie should skip it, but fill in
  // the form as a fallback in case the cookie doesn't work (anymore).
  const handleAgeGate = async () => {
    const gate = page.locator('[role="dialog"]:has-text("date of birth")');
    const appeared = await gate.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false);
    if (!appeared) return false;
    console.log('  Got "Enter your date of birth" - filling in the age gate.');
    for (const [label, value] of [['Month', '01'], ['Day', '01'], ['Year', '1990']]) {
      await gate.locator(`[role="combobox"][aria-label="${label}"]`).click();
      // the text is in a child element, so `:text-is()` doesn't work here
      await page.locator('[role="listbox"]:visible [role="option"]').filter({ hasText: new RegExp(`^${value}$`) }).first().click();
    }
    await gate.locator('button:has-text("Continue")').click();
    await gate.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => { });
    return true;
  };

  // Opens a game page and deals with the age gate that might cover it.
  const openGamePage = async url => {
    await page.goto(url); // , { waitUntil: 'domcontentloaded' });
    await handleAgeGate();
  };

  // Logs in with the email/password (or waits for a manual login in the browser) and
  // returns to `target`. This is the last resort, the session is restored automatically
  // whenever possible (see restoreSession above).
  const login = async target => {
    console.error('Not signed in anymore. Please login in the browser or here in the terminal.');
    if (!cfg.debug) context.setDefaultTimeout(cfg.login_timeout); // give user some extra time to log in
    console.info(`Login timeout is ${cfg.login_timeout / 1000} seconds!`);
    await page.goto(URL_LOGIN(target), { waitUntil: 'domcontentloaded' });
    // the accounts portal might show the "Welcome back" screen with the remembered account
    if (await selectRememberedAccount(target)) {
      // check the session on a page of the new storefront
      await page.goto(URL_SESSION, { waitUntil: 'domcontentloaded' });
      if (await waitForLogin(10000)) {
        console.log('  Session restored with the remembered account.');
        if (!cfg.debug) context.setDefaultTimeout(cfg.timeout);
        return;
      }
    }
    if (cfg.eg_email && cfg.eg_password) console.info('Using email and password from environment.');
    else console.info('Press ESC to skip the prompts if you want to login in the browser (not possible in headless mode).');
    const notifyBrowserLogin = async () => {
      console.log('Waiting for you to login in the browser.');
      await notify('epic-games: no longer signed in and not enough options set for automatic login.');
      if (BROWSER_HEADLESS) {
        console.log('Run `SHOW=1 node epic-games` to login in the opened browser.');
        await context.close(); // finishes potential recording
        process.exit(1);
      }
    };
    const email = cfg.eg_email || await prompt({ message: 'Enter email' });
    if (!email) await notifyBrowserLogin();
    else {
      // await page.click('text=Sign in with Epic Games');
      page.waitForSelector('.h_captcha_challenge iframe').then(async () => {
        console.error('Got a captcha during login (likely due to too many attempts)! You may solve it in the browser, get a new IP or try again in a few hours.');
        await notify('epic-games: got captcha during login. Please check.');
      }).catch(_ => { });
      page.waitForSelector('p:has-text("Incorrect response.")').then(async () => {
        console.error('Incorrect response for captcha!');
      }).catch(_ => { });
      await page.fill('#email', email);
      // Epic switches between a single-step (email+password) and a two-step (email, then password) login form
      if (await page.locator('button#continue').count()) await page.click('button#continue');
      const password = email && (cfg.eg_password || await prompt({ type: 'password', message: 'Enter password' }));
      if (!password) await notifyBrowserLogin();
      else {
        await page.fill('#password', password);
        // 'Sign in' for the two-step form, fall back to a generic submit for the single-step form
        await page.locator('button#sign-in, button[type="submit"]').first().click();
      }
      const error = page.locator('#form-error-message');
      error.waitFor().then(async () => {
        console.error('Login error:', await error.innerText());
        console.log('Please login in the browser!');
      }).catch(_ => { });
      // handle MFA, but don't await it
      page.waitForURL('**/id/login/mfa**').then(async () => {
        console.log('Enter the security code to continue - This appears to be a new device, browser or location. A security code has been sent to your email address at ...');
        // TODO locator for text (email or app?)
        const otp = cfg.eg_otpkey && authenticator.generate(cfg.eg_otpkey) || await prompt({ type: 'text', message: 'Enter two-factor sign in code', validate: n => n.toString().length == 6 || 'The code must be 6 digits!' }); // can't use type: 'number' since it strips away leading zeros and codes sometimes have them
        await page.locator('input[name="code-input-0"]').pressSequentially(otp.toString());
        await page.click('button[type="submit"]');
      }).catch(_ => { });
    }
    await page.waitForURL(url => isTargetUrl(url, target));
    // the page was rendered before the new session was set - load the target again
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    if (!cfg.debug) context.setDefaultTimeout(cfg.timeout);
  };

  // Check the session on a page of the new storefront (the legacy free-games page reports
  // the store token, which can be valid while the storefront renders an anonymous user).
  await page.goto(URL_SESSION, { waitUntil: 'domcontentloaded' });
  if (await isSecurityCheck()) {
    console.error('The store blocks this browser with a security check ("Just a moment...") - a visible browser is required.');
    await notify('epic-games: the store blocked the browser with a security check.');
    throw new Error('The store is blocking this browser.');
  }
  let session_restored = await waitForLogin(10000);
  if (!session_restored) {
    session_restored = await restoreSession(URL_CLAIM);
    if (!session_restored) await login(URL_CLAIM); // last resort: email/password or manual login
  }
  if (cfg.time) console.timeEnd('login');
  if (cfg.time) console.time('claim all games');

  await page.goto(URL_CLAIM, { waitUntil: 'domcontentloaded' });
  user = await page.locator('egs-navigation').getAttribute('displayname'); // 'null' if !isloggedin
  console.log(`Signed in as ${user}`);
  db.data[user] ||= {};

  // Detect free games
  const game_loc = page.locator('a:has(span:text-is("Free Now"))');
  await game_loc.last().waitFor().catch(_ => {
    // rarely there are no free games available -> catch Timeout
    // TODO would be better to wait for alternative like 'coming soon' instead of waiting for timeout
    // see https://github.com/vogler/free-games-claimer/issues/210#issuecomment-1727420943
    console.error('Seems like currently there are no free games available in your region...');
    // urls below should then be an empty list
  });
  // clicking on `game_sel` sometimes led to a 404, see https://github.com/vogler/free-games-claimer/issues/25
  // debug showed that in those cases the href was still correct, so we `goto` the urls instead of clicking.
  // Alternative: parse the json loaded to build the page https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions
  // i.e. filter data.Catalog.searchStore.elements for .promotions.promotionalOffers being set and build URL with .catalogNs.mappings[0].pageSlug or .urlSlug if not set to some wrong id like it was the case for spirit-of-the-north-f58a66 - this is also what's done here: https://github.com/claabs/epicgames-freegames-node/blob/938a9653ffd08b8284ea32cf01ac8727d25c5d4c/src/puppet/free-games.ts#L138-L213
  const urlSlugs = await Promise.all((await game_loc.elementHandles()).map(a => a.getAttribute('href')));
  const urls = urlSlugs.map(s => 'https://store.epicgames.com' + s);
  // avoid console.log(array): util.inspect escapes the color codes and wraps strings in its own green
  console.log(`Free games:\n  ${urls.map(u => pastelBlue(u)).join('\n  ')}`);

  for (const url of urls) {
    if (cfg.time) console.time('claim game');
    await openGamePage(url);

    // The storefront needs the accounts session - if it's expired, the product page is
    // rendered for an anonymous user. Restore the session (automatically if possible),
    // but don't try it endlessly: at most `MAX_SESSION_RESTORES` times per run.
    if (!await waitForLogin(10000) && session_restores++ < MAX_SESSION_RESTORES) {
      console.error('Not signed in on the product page - restoring the session.');
      if (!await restoreSession(url)) await login(url);
      await openGamePage(url);
      if (!await waitForLogin(10000)) {
        console.error('  Still not signed in - skipping this game.');
        continue;
      }
    }

    // when loading, the button text is empty -> need to wait for some text {'get', 'in library', 'requires base game'} -> just wait for any text to not be too specific; :text-matches("\w+") somehow didn't work - https://github.com/vogler/free-games-claimer/issues/375
    const purchaseBtn = page.locator(PURCHASE_CTA).first();
    await purchaseBtn.waitFor();
    await page.waitForFunction(selector => {
      // eslint-disable-next-line no-undef
      const btn = document.querySelector(selector);
      return btn && btn.textContent.trim() && !(/^loading$/i).test(btn.textContent.trim());
    }, PURCHASE_CTA);
    const btnText = (await purchaseBtn.innerText()).trim().toLowerCase(); // barrier to block until page is loaded

    // click Continue if 'This game contains mature content recommended only for ages 18+'
    if (await page.locator('button:has-text("Continue")').count() > 0) {
      // the age gate is handled above, so this is the mature content notice
      console.log('  This game contains mature content recommended only for ages 18+');
      if (await page.locator('[data-testid="AgeSelect"]').count()) {
        console.error('  Got "To continue, please provide your date of birth" - This shouldn\'t happen due to cookie set above. Please report to https://github.com/vogler/free-games-claimer/issues/275');
        await page.locator('#month_toggle').click();
        await page.locator('#month_menu li:has-text("01")').click();
        await page.locator('#day_toggle').click();
        await page.locator('#day_menu li:has-text("01")').click();
        await page.locator('#year_toggle').click();
        await page.locator('#year_menu li:has-text("1987")').click();
      }
      await page.click('button:has-text("Continue")', { delay: 111 });
      await page.waitForTimeout(2000);
    }

    let title;
    let bundle_includes;
    if (await page.locator('span:text-is("About Bundle")').count()) {
      title = (await page.locator('span:has-text("Buy"):left-of([data-testid="purchase-cta-button"], [class*="sidebarBuyButton"])').first().innerText()).replace('Buy ', '');
      // h1 first didn't exist for bundles but now it does... However h1 would e.g. be 'Fallout® Classic Collection' instead of 'Fallout Classic Collection'
      try {
        bundle_includes = await Promise.all((await page.locator('.product-card-top-row h5').all()).map(b => b.innerText()));
      } catch (e) {
        console.error('Failed to get "Bundle Includes":', e);
      }
    } else {
      title = await page.locator('h1').first().innerText();
    }
    const game_id = page.url().split('/').pop();
    const existedInDb = db.data[user][game_id];
    db.data[user][game_id] ||= { title, time: datetime(), url: page.url() }; // this will be set on the initial run only!
    console.log('Current free game:', lavender(title));
    if (bundle_includes) console.log('  This bundle includes:', bundle_includes);
    const notify_game = { title, url, status: 'failed' };
    notify_games.push(notify_game); // status is updated below

    if ((/in (your )?library/i).test(btnText)) {
      console.log(pastelGreen('  Already in library! Nothing to claim.'));
      if (!existedInDb) await notify(`Game already in library: ${url}`);
      notify_game.status = 'existed';
      db.data[user][game_id].status ||= 'existed'; // does not overwrite claimed or failed
      if (db.data[user][game_id].status.startsWith('failed')) db.data[user][game_id].status = 'manual'; // was failed but now it's claimed
    } else if ((/requires base game/i).test(btnText)) {
      console.log('  Requires base game! Nothing to claim.');
      notify_game.status = 'requires base game';
      db.data[user][game_id].status ||= 'failed:requires-base-game';
      // TODO claim base game if it is free
      const baseUrl = 'https://store.epicgames.com' + await page.locator('a:has-text("Overview")').getAttribute('href');
      console.log('  Base game:', pastelBlue(baseUrl));
      // await page.click('a:has-text("Overview")');
      // TODO handle this via function call for base game above since this will never terminate if DRYRUN=1
      urls.push(baseUrl); // add base game to the list of games to claim
      urls.push(url); // add add-on itself again
    } else if ((/^get\b/i).test(btnText)) { // GET
      console.log('  Not in library yet! Click', btnText);
      await purchaseBtn.click({ delay: 11 }); // got stuck here without delay (or mouse move), see #75, 1ms was also enough

      // click Continue if 'Device not supported. This product is not compatible with your current device.' - avoided by Windows userAgent?
      page.click('button:has-text("Continue")').catch(_ => { }); // needed since change from Chromium to Firefox?

      // click 'Yes, buy now' if 'This edition contains something you already have. Still interested?'
      page.click('button:has-text("Yes, buy now")').catch(_ => { });

      // Accept End User License Agreement (only needed once)
      page.locator(':has-text("end user license agreement")').waitFor().then(async () => {
        console.log('  Accept End User License Agreement (only needed once)');
        console.log(page.innerHTML);
        console.log('Please report the HTML above here: https://github.com/vogler/free-games-claimer/issues/371');
        await page.locator('input#agree').check(); // TODO Bundle: got stuck here; likely unrelated to bundle and locator just changed: https://github.com/vogler/free-games-claimer/issues/371
        await page.locator('button:has-text("Accept")').click();
      }).catch(_ => { });

      // it then creates an iframe for the purchase
      // the storefront sends you to the login page when the account session expired
      const checkout = await Promise.race([
        page.waitForSelector(CHECKOUT_IFRAME, { timeout: cfg.timeout }).then(() => 'checkout', () => 'none'),
        page.waitForURL('**/id/login**', { timeout: cfg.timeout }).then(() => 'login', () => 'none'),
      ]);
      if (checkout == 'login') {
        console.error('  Login required! The account session expired - please login in the browser and try again.');
        db.data[user][game_id].status = notify_game.status = 'login-required';
        if (cfg.time) console.timeEnd('claim game');
        continue;
      }
      if (checkout != 'checkout') throw new Error('The checkout did not appear - the store layout probably changed again.');
      const iframe = page.frameLocator(CHECKOUT_IFRAME);
      // skip game if unavailable in region, https://github.com/vogler/free-games-claimer/issues/46 TODO check games for account's region
      if (await iframe.locator(':has-text("unavailable in your region")').count() > 0) {
        console.error('  This product is unavailable in your region!');
        db.data[user][game_id].status = notify_game.status = 'unavailable-in-region';
        if (cfg.time) console.timeEnd('claim game');
        continue;
      }

      iframe.locator('.payment-pin-code').waitFor().then(async () => {
        if (!cfg.eg_parentalpin) {
          console.error('  EG_PARENTALPIN not set. Need to enter Parental Control PIN manually.');
          notify('epic-games: EG_PARENTALPIN not set. Need to enter Parental Control PIN manually.');
        }
        await iframe.locator('input.payment-pin-code__input').first().pressSequentially(cfg.eg_parentalpin);
        await iframe.locator('button:has-text("Continue")').click({ delay: 11 });
      }).catch(_ => { });

      if (cfg.debug) await page.pause();
      if (cfg.dryrun) {
        console.log('  DRYRUN=1 -> Skip order!');
        notify_game.status = 'skipped';
        if (cfg.time) console.timeEnd('claim game');
        continue;
      }

      // Playwright clicked before button was ready to handle event, https://github.com/vogler/free-games-claimer/issues/84#issuecomment-1474346591
      // Epic renamed the checkout button from "Place Order" to "Add to library" (new "this game is free" layout) - support both
      await iframe.locator('button:not(:has(.payment-loading--loading))').filter({ hasText: /Add to library|Place Order/ }).click({ delay: 11 });

      // I Agree button is only shown for EU accounts! https://github.com/vogler/free-games-claimer/pull/7#issuecomment-1038964872
      const btnAgree = iframe.locator('button:has-text("I Accept")');
      btnAgree.waitFor().then(() => btnAgree.click()).catch(_ => { }); // EU: wait for and click 'I Agree'
      try {
        // context.setDefaultTimeout(100 * 1000); // give time to solve captcha, iframe goes blank after 60s?
        const captcha = iframe.locator('#h_captcha_challenge_checkout_free_prod iframe');
        captcha.waitFor().then(async () => { // don't await, since element may not be shown
          // console.info('  Got hcaptcha challenge! NopeCHA extension will likely solve it.')
          console.error('  Got hcaptcha challenge! Lost trust due to too many login attempts? You can solve the captcha in the browser or get a new IP address.');
          // await notify(`epic-games: got captcha challenge right before claim of <a href="${url}">${title}</a>. Solve it in the browser.`); // TODO not all apprise services understand HTML: https://github.com/vogler/free-games-claimer/pull/417
          await notify(`epic-games: got captcha challenge for.\nGame link: ${url}`);
          // TODO could even create purchase URL, see https://github.com/vogler/free-games-claimer/pull/130
          // await page.waitForTimeout(2000);
          // const p = path.resolve(cfg.dir.screenshots, 'epic-games', 'captcha', `${filenamify(datetime())}.png`);
          // await captcha.screenshot({ path: p });
          // console.info('  Saved a screenshot of hcaptcha challenge to', p);
          // console.error('  Got hcaptcha challenge. To avoid it, get a link from https://www.hcaptcha.com/accessibility'); // TODO save this link in config and visit it daily to set accessibility cookie to avoid captcha challenge?
        }).catch(_ => { }); // may time out if not shown
        iframe.locator('.payment__errors:has-text("Failed to challenge captcha, please try again later.")').waitFor().then(async () => {
          console.error('  Failed to challenge captcha, please try again later.');
          await notify('epic-games: failed to challenge captcha. Please check.');
        }).catch(_ => { });
        // The confirmation differs between Epic layouts: "Thanks for your order!" on the old checkout,
        // "It's all yours" etc. on the new one, or just the purchase button flipping to "In Library"; wait for whichever shows up
        await Promise.any([
          page.locator('text=Thanks for your order!').waitFor({ state: 'attached' }), // old checkout layout
          page.locator('text=It\'s all yours').waitFor({ state: 'attached' }),
          page.locator('text=Download the Epic Games Launcher to play').waitFor({ state: 'attached' }),
          page.locator('text=Is Epic Games Launcher installed?').waitFor({ state: 'attached' }),
          page.waitForFunction(selector => { // new layout closes the iframe and flips the purchase button to "In Library"
            // eslint-disable-next-line no-undef
            const btn = document.querySelector(selector);
            return btn && (/in library/i).test(btn.textContent);
          }, PURCHASE_CTA),
        ]);
        db.data[user][game_id].status = 'claimed';
        db.data[user][game_id].time = datetime(); // claimed time overwrites failed/dryrun time
        console.log('  Claimed successfully!');
        // context.setDefaultTimeout(cfg.timeout);
      } catch (e) {
        console.log(e);
        // console.error('  Failed to claim! Try again if NopeCHA timed out. Click the extension to see if you ran out of credits (refill after 24h). To avoid captchas try to get a new IP or set a cookie from https://www.hcaptcha.com/accessibility');
        console.error('  Failed to claim! To avoid captchas try to get a new IP address.');
        const p = screenshot('failed', `${game_id}_${filenamify(datetime())}.png`);
        await page.screenshot({ path: p, fullPage: true });
        db.data[user][game_id].status = 'failed';
      }
      notify_game.status = db.data[user][game_id].status; // claimed or failed

      const p = screenshot(`${game_id}.png`);
      if (!existsSync(p)) await page.screenshot({ path: p, fullPage: false }); // fullPage is quite long...
    } else {
      // e.g. 'Buy Now' - the game is not free, so don't click it (that would cost money)
      console.error(`  Skipping: the purchase button says "${btnText}" - this game is not free.`);
      notify_game.status = 'not-free';
      db.data[user][game_id].status = 'not-free';
    }
    if (cfg.time) console.timeEnd('claim game');
  }
  if (cfg.time) console.timeEnd('claim all games');
} catch (error) {
  process.exitCode ||= 1;
  console.error('--- Exception:');
  console.error(error); // .toString()?
  // dump the buttons of the current page - helps to spot changed store layouts
  try {
    // eslint-disable-next-line no-undef
    const buttons = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map(b => {
      const id = b.getAttribute('data-testid') || String(b.className || '').replace(/\s*eds_\S+/g, ' ').trim();
      const text = (b.innerText || '').trim().replace(/\s+/g, ' ');
      return text ? `${id}: ${text}` : null;
    }).filter(Boolean).slice(0, 20));
    console.error('Buttons on the page:', buttons);
  } catch {
    // ignore - the page might be gone
  }
  if (error.message && process.exitCode != 130) notify(`epic-games failed: ${error.message.split('\n')[0]}`);
} finally {
  await db.write(); // write out json db
  if (notify_games.filter(g => g.status == 'claimed' || g.status == 'failed').length) { // don't notify if all have status 'existed', 'manual', 'requires base game', 'unavailable-in-region', 'skipped'
    notify(`epic-games (${user}):<br>${html_game_list(notify_games)}`);
  }
}
if (cfg.debug) writeFileSync(path.resolve(cfg.dir.browser, 'cookies.json'), JSON.stringify(await context.cookies()));
if (page.video()) console.log('Recorded video:', await page.video().path());
await context.close();
