<p align="center">
<img alt="logo-free-games-claimer" src="https://user-images.githubusercontent.com/493741/214588518-a4c89998-127e-4a8c-9b1e-ee4a9d075715.png" />
</p>

[![Code Smells](https://sonarcloud.io/api/project_badges/measure?project=vogler_free-games-claimer&metric=code_smells)](https://sonarcloud.io/project/overview?id=vogler_free-games-claimer)
# free-games-claimer

Claims free games periodically on
- <img src="https://github.com/user-attachments/assets/82e9e9bf-b6ac-4f20-91db-36d2c8429cb6" width="32" align="middle" /> [Epic Games Store](https://www.epicgames.com/store/free-games)
- <img src="https://github.com/user-attachments/assets/7627a108-20c6-4525-a1d8-5d221ee89d6e" width="32" align="middle" /> [Amazon Prime Gaming](https://gaming.amazon.com)
- <img src="https://github.com/user-attachments/assets/49040b50-ee14-4439-8e3c-e93cafd7c3a5" width="32" align="middle" /> [GOG](https://www.gog.com)
- <img src="https://github.com/user-attachments/assets/3582444b-f23b-448d-bf31-01668cd0313a" width="32" align="middle" /> [Unreal Engine (Assets)](https://www.unrealengine.com/marketplace/en-US/assets?count=20&sortBy=effectiveDate&sortDir=DESC&start=0&tag=4910) ([experimental](https://github.com/vogler/free-games-claimer/issues/44), same login as Epic Games)

Pull requests welcome :)

![Telegram Screenshot](https://user-images.githubusercontent.com/493741/214667078-eb5c1877-2bdd-40c1-b94e-4a50d6852c06.png)

_Fork of [vogler/free-games-claimer](https://github.com/vogler/free-games-claimer) with a Windows-friendly launcher, Patchright as browser automation engine and fixes for Epic's new storefront._

_Works on Windows/macOS/Linux._

## How to run

1. [Install Node.js](https://nodejs.org/en/download) (v17 or newer)
2. [Install Google Chrome](https://www.google.com/chrome/) - the Epic Games script drives the installed Chrome, not a bundled Chromium
3. Clone/download this repository and `cd` into it in a terminal
4. `npm install && npx patchright install chrome`
5. `pip install apprise` (or use [pipx](https://github.com/pypa/pipx) if you have [problems](https://stackoverflow.com/questions/75608323/how-do-i-solve-error-externally-managed-environment-every-time-i-use-pip-3)) to install [apprise](https://github.com/caronc/apprise) if you want notifications
6. To get updates: `git pull; npm install`

Then run the scripts directly:

```
node epic-games
node prime-gaming
node gog
node steam
node unrealengine
```

Or use the Windows launcher, which runs all stores, can limit them to some, and can save the output to a log file:

```
ClaimGames.cmd                      :: claim all stores
ClaimGames.cmd --claim epic prime   :: only these stores
ClaimGames.cmd --show --log         :: show the browser and save the output
ClaimGames.cmd --help               :: all options
```

## Usage

All scripts start an automated browser instance via Patchright (Chromium).
`epic-games`, `prime-gaming`, `gog` and `unrealengine` always run with the browser shown, because these stores answer with a captcha challenge for hidden browsers. `aliexpress`, `steam` and `steam-games` run hidden unless `SHOW=1` is set.

The Epic Games store blocks hidden browsers entirely: Cloudflare answers every page and API request with a "Just a moment..." security check that never resolves. The script detects that and aborts with a clear message - use a visible browser.

When running the first time, you have to login for each store you want to claim games on.
You can login indirectly via the terminal or directly in the browser. The scripts will wait until you are successfully logged in.

There will be prompts in the terminal asking you to enter email, password, and afterwards some OTP (one time password / security code) if you have 2FA/MFA (two-/multi-factor authentication) enabled. If you want to login yourself via the browser, you can press escape in the terminal to skip the prompts.

After login, the script will continue claiming the current games. If you still wait after you are already logged in, you can restart it (and open an issue).

### Session handling (Epic Games)

Epic's storefront uses two separate sessions and they can disagree:

- the **store token** (`EPIC_EG1`) is used by the old free-games page,
- the **accounts session** (`EPIC_SSO`) is used by the new storefront that serves the game pages.

The store token can still be valid while the accounts session expired, which is why the store could report "signed in" while the game page showed an anonymous user. The script therefore checks the session on a page of the new storefront and restores it automatically when needed:

1. the store marks the client with `EPIC_AUTH_SKIP_<client id>` when its silent login failed - that marker is removed so the store retries,
2. the accounts portal shows a "Welcome back" screen with the remembered account(s) - the account of the configured user (`EG_EMAIL`) is selected automatically,
3. only if that fails, the script asks for email and password (or waits for a manual login in the browser).

The same happens for every game page, so a session that expires during a run is recovered without a restart.

### Configuration / Options
Options are set via [environment variables](https://kinsta.com/knowledgebase/what-is-an-environment-variable/) which allow for flexible configuration.

Available options/variables and their default values:

| Option         	| Default 	| Description                                                           	|
|----------------	|---------	|------------------------------------------------------------------------	|
| SHOW           	| 0       	| Show the browser if 1 (only for the stores that can run hidden).       	|
| WIDTH          	| 1920    	| Width of the opened browser.                                           	|
| HEIGHT         	| 1080    	| Height of the opened browser.                                          	|
| NOTIFY         	|         	| Notification services to use (Pushover, Slack, Telegram...), see below. [Apprise](https://github.com/caronc/apprise)	|
| NOTIFY_TITLE   	|         	| Optional title for notifications, e.g. for Pushover.                    	|
| BROWSER_DIR    	| data/browser	| Directory for the browser profile, e.g. for multiple accounts.     	|
| SCREENSHOTS_DIR	| data/screenshots	| Directory for the screenshots that are saved.                   	|
| TIMEOUT        	| 60      	| Timeout for any page action in seconds. Should be fine even on slow machines.	|
| LOGIN_TIMEOUT  	| 180     	| Timeout for login in seconds. Will wait twice (prompt + manual login). 	|
| DEBUG          	| 0       	| Run with the Playwright inspector (also `PWDEBUG=1`).                	|
| DEBUG_NETWORK  	| 0       	| Log all network requests/responses of the store pages.               	|
| DRYRUN         	| 0       	| Don't claim anything - only check what would be claimed.               	|
| TIME           	| 0       	| Log the duration of each step.                                         	|
| RECORD         	| 0       	| Record a video and a HAR file of the run.                             	|
| INTERACTIVE    	| 0       	| Confirm every claim in the terminal.                                  	|
| AUTOMATION     	| patchright	| Browser automation engine: `patchright` or `playwright`.           	|
| EMAIL          	|         	| Default email for any login.                                           	|
| PASSWORD       	|         	| Default password for any login.                                        	|
| EG_EMAIL       	|         	| Epic Games email for login. Overrides EMAIL.                           	|
| EG_PASSWORD    	|         	| Epic Games password for login. Overrides PASSWORD.                     	|
| EG_OTPKEY      	|         	| Epic Games MFA OTP key.                                                	|
| EG_PARENTALPIN 	|         	| Epic Games Parental Controls PIN.                                      	|
| PG_EMAIL       	|         	| Prime Gaming email for login. Overrides EMAIL.                         	|
| PG_PASSWORD    	|         	| Prime Gaming password for login. Overrides PASSWORD.                   	|
| PG_OTPKEY      	|         	| Prime Gaming MFA OTP key.                                              	|
| PG_REDEEM      	| 0       	| Prime Gaming: try to redeem keys on external stores ([experimental](https://github.com/vogler/free-games-claimer/issues/5)).    	|
| PG_CLAIMDLC    	| 0       	| Prime Gaming: try to claim DLCs ([experimental](https://github.com/vogler/free-games-claimer/issues/55)).    	|
| PG_TIMELEFT    	|         	| Prime Gaming: only claim games with N days left to claim them.         	|
| GOG_EMAIL      	|         	| GOG email for login. Overrides EMAIL.                                  	|
| GOG_PASSWORD   	|         	| GOG password for login. Overrides PASSWORD.                            	|
| GOG_NEWSLETTER 	| 0       	| Do not unsubscribe from newsletter after claiming a game if 1.         	|
| LG_EMAIL       	|         	| Legacy Games: email to use for redeeming (if not set, defaults to PG_EMAIL)  |
| STEAM_USERNAME 	|         	| Steam account name for login. Overrides EMAIL.                         	|
| STEAM_PASSWORD 	|         	| Steam password for login. Overrides PASSWORD.                          	|
| STEAM_ID       	|         	| Steam community id for the owned games export (`steam-games`).         	|

See `src/config.js` for all options.

#### Browser automation

The scripts drive a Chromium browser through [Patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright) by default - a stealth-patched
[Playwright](https://playwright.dev) build for Chromium that avoids bot/captcha detection. You can choose the engine with the `AUTOMATION` option:

| Option      | Default    | Description                                                                        |
|-------------|------------|------------------------------------------------------------------------------------|
| AUTOMATION  | patchright | Browser automation engine to use: `patchright` (default) or `playwright`.          |

```sh
AUTOMATION=patchright node epic-games   # default
AUTOMATION=playwright node epic-games   # plain Playwright (Chromium)
```

- `patchright` (default) is installed with `npm install && npx patchright install chrome`.
- `playwright` is optional and must be installed separately: `npm install playwright && npx playwright install chrome`.
- If the selected engine is not installed, the script fails with a clear error message telling you how to install it - it does not silently fall back.

#### How to set options
On Linux/macOS you can prefix the variables you want to set, for example `EMAIL=foo@bar.baz SHOW=1 node epic-games` will show the browser and skip asking you for your login email. On Windows you have to use `set`, [example](https://github.com/vogler/free-games-claimer/issues/314).
You can also put options in `data/config.env` which will be loaded by [dotenv](https://github.com/motdotla/dotenv). That file is the easiest way to configure an unattended run:

```
EG_EMAIL=foo@bar.baz
EG_PASSWORD=yourpassword
EG_OTPKEY=yourbase32totpsecret
NOTIFY='tgram://bottoken/ChatID'
```

### Notifications
The scripts will try to send notifications for successfully claimed games and any errors like needing to log in or encountered captchas (should not happen).

[apprise](https://github.com/caronc/apprise) is used for notifications and offers many services including Pushover, Slack, Telegram, SMS, Email, desktop and custom notifications.
You just need to set `NOTIFY` to the notification services you want to use, e.g. `NOTIFY='mailto://myemail:mypass@gmail.com' 'pbul://o.gn5kj6nfhv736I7jC3cj3QLRiyhgl98b'` - refer to their list of services and [examples](https://github.com/caronc/apprise#command-line-usage).

### Automatic login, two-factor authentication
If you set the options for email, password and OTP key, there will be no prompts and logins should happen automatically. This is optional since all stores should stay logged in since cookies are refreshed.
To get the OTP key, it is easiest to follow the store's guide for adding an authenticator app. You should also scan the shown QR code with your favorite app to have an alternative method for 2FA.

- **Epic Games**: visit [password & security](https://www.epicgames.com/account/password), enable 'third-party authenticator app', copy the 'Manual Entry Key' and use it to set `EG_OTPKEY`.
- **Prime Gaming**: visit Amazon 'Your Account › Login & security', 2-step verification › Manage › Add new app › Can't scan the barcode, copy the bold key and use it to set `PG_OTPKEY`
- **GOG**: only offers OTP via email

Beware that storing passwords and OTP keys as clear text may be a security risk. Use a unique/generated password!

### Epic Games Store
Run `node epic-games`.

The store shows an "Enter your date of birth" dialog for some age ratings. The script sets the cookie that skips that dialog and fills the form if it appears anyway.

### Amazon Prime Gaming
Run `node prime-gaming`.

Claiming the Amazon Games works out-of-the-box, however, for games on external stores you need to either link your account or redeem a key.

- Stores that require account linking: Epic Games, Battle.net, Origin.
- Stores that require redeeming a key: GOG.com, Microsoft Games, Legacy Games.

  Keys and URLs are printed to the console, included in notifications and saved in `data/prime-gaming.json`. A screenshot of the page with the key is also saved to `data/screenshots`.
  [TODO](https://github.com/vogler/free-games-claimer/issues/5): ~~redeem keys on external stores.~~

### Run periodically
#### How often?
Epic Games usually has two free games *every week*, before Christmas every day.
Prime Gaming has new games *every month* or more often during Prime days.
GOG usually has one new game every couples of weeks.
Unreal Engine has new assets to claim *every first Tuesday of a month*.

It is safe to run the scripts every day.

#### How to schedule?
The scripts will claim currently available games and then exit.
If you want it to run regularly, you have to schedule the runs yourself:

- Linux/macOS: `crontab -e` ([example](https://github.com/vogler/free-games-claimer/discussions/56))
- macOS: [launchd](https://stackoverflow.com/questions/132955/how-do-i-set-a-task-to-run-every-so-often)
- Windows: [task scheduler](https://active-directory-wp.com/docs/Usage/How_to_add_a_cron_job_on_Windows/Scheduled_tasks_and_cron_jobs_on_Windows/index.html) ([example](https://github.com/vogler/free-games-claimer/wiki/%5BHowTo%5D-Schedule-runs-on-Windows)), [other options](https://stackoverflow.com/questions/132971/what-is-the-windows-version-of-cron), or just put the command in a `.bat` file in Autostart if you restart often...
- any OS: use a process manager like [pm2](https://pm2.keymetrics.io/docs/usage/restart-strategies/)

### Problems?

Check the open [issues](https://github.com/vogler/free-games-claimer/issues) and comment there or open a new issue.

If you're a developer, you can use `PWDEBUG=1 ...` to [inspect](https://playwright.dev/docs/inspector) which opens a debugger where you can step through the script.


## History/DevLog
<details>
  <summary>Click to expand</summary>

Tried [epicgames-freebies-claimer](https://github.com/Revadike/epicgames-freebies-claimer), but had problems since epicgames introduced hcaptcha (see [issue](https://github.com/Revadike/epicgames-freebies-claimer/issues/172)).

Played around with puppeteer before, now trying newer https://playwright.dev which is pretty similar.

Added [main.spec.ts](https://github.com/vogler/epicgames-claimer/commit/e5ce7916ab6329cfc7134677c4d89c2b3fa3ba97#diff-d18d03e9c407a20e05fbf03cbd6f9299857740544fb6b50d6a70b9c6fbc35831) which was the test script generated by `npx playwright codegen` with manual fix for clicking buttons in an iframe. Can be executed by `npx playwright test`. The test runner has options `--debug` and `--timeout` and can execute typescript which is nice. However, this only worked up to the button 'I Agree', and then showed an hcaptcha.

Button selectors should preferably use text in order to be more stable against changes in the DOM.

Renamed repository from epicgames-claimer to free-games-claimer since a script for Amazon Prime Gaming was also added. Removed all old scripts in favor of just `epic-games.js` and `prime-gaming.js`.

epic games: `headless` mode gets hcaptcha challenge. More details/references in [issue](https://github.com/vogler/free-games-claimer/issues/2).

v1.0 Standalone scripts node epic-games and node prime-gaming using Chromium.

Added options via env vars, configurable in `data/config.env`.

Added OTP generation via otplib for automatic login, even with 2FA.

Added notifications via [apprise](https://github.com/caronc/apprise).
</details>

[![Star History Chart](https://api.star-history.com/svg?repos=vogler/free-games-claimer&type=Date)](https://star-history.com/#vogler/free-games-claimer&Date)
<!-- [![Stargazers over time](https://starchart.cc/vogler/free-games-claimer.svg?variant=adaptive)](https://starchart.cc/vogler/free-games-claimer) -->

![Alt](https://repobeats.axiom.co/api/embed/a1c5e6e420d90e0d6b34c128e92a69a44138faa.svg "Repobeats analytics image")

---

Logo with smaller aspect ratio (for Telegram bot etc.): 👾 - [emojipedia](https://emojipedia.org/alien-monster/)

![logo-fgc](https://user-images.githubusercontent.com/493741/214589922-093d6557-6393-421c-b577-da58ff3671bc.png)
