# Tinkerbox

[![Latest release](https://img.shields.io/github/v/release/theharisshah/tinkerbox)](https://github.com/theharisshah/tinkerbox/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/theharisshah/tinkerbox/total)](https://github.com/theharisshah/tinkerbox/releases)
[![License: MIT](https://img.shields.io/github/license/theharisshah/tinkerbox)](LICENSE)
![Platforms: macOS | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey)
![PHP 7.4+](https://img.shields.io/badge/PHP-7.4%2B-777BB4?logo=php&logoColor=white)
![Laravel](https://img.shields.io/badge/Laravel-ready-FF2D20?logo=laravel&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white)
![Vue 3](https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs&logoColor=white)
[![Stars](https://img.shields.io/github/stars/theharisshah/tinkerbox?style=social)](https://github.com/theharisshah/tinkerbox/stargazers)

Tinkerbox is an independent, open-source desktop scratchpad for PHP and Laravel. Write a few lines in the editor,
press ⌘R / Ctrl+R, and the code runs inside your project with its framework booted, the way `php artisan tinker`
would run it. The value of the last expression, every dump, the SQL that ran and any exception show up next to the
editor as structured, collapsible output.

It is an Electron app built with Vue 3 and Monaco. Code runs on your own machine with a PHP binary you already
have: nothing is uploaded, and nothing is written into your project.

![Magic comments and the code coverage gutter](docs/screenshots/magic-comments.png)

| SQL queries with bindings filled in | Eloquent models, dates and closures |
| --- | --- |
| ![SQL query cards](docs/screenshots/sql-queries.png) | ![Special dumps for models, Carbon and closures](docs/screenshots/eloquent-dumps.png) |

| Readable exceptions, inline in the editor and in the output |
| --- |
| ![Exception view](docs/screenshots/exceptions.png) |

## Features

**Running code**

- Fresh PHP process per run with the project bootstrapped first; ⌘R / Ctrl+R runs the editor (or only the
  selection), and running again stops a script that is still going.
- `<?php` is optional and a missing trailing semicolon is fine. The value of the last expression is shown, like
  Tinker. Classes and functions declared in the editor just work, and short class names are aliased
  (`User::first()` without the namespace).
- Buffered or real-time output, timeouts and cancelling, `exit` / `die` / `dd()` handled, warnings and deprecations
  collected as diagnostics instead of aborting, execution time and peak memory per run.
- Optional `declare(strict_types=1)`, auto-evaluate (live) mode, and Xdebug step debugging per project.
- A Laravel Sandbox (a full Laravel app installed on demand with Composer) for trying things without a project, and
  a plain PHP mode.

**Frameworks and drivers**

- Built-in drivers for Laravel, Lumen, Laravel Zero, Statamic, October CMS, Testbench, Symfony, WordPress (also
  Bedrock and Radicle), Drupal 7 and 8+, Craft CMS, Magento 2, Shopware, Kirby, Moodle, PrestaShop, TYPO3, CakePHP,
  CodeIgniter 4, Yii 2, Joomla, any Composer project and plain PHP.
- Custom drivers written in PHP, per machine or per project (see [Custom drivers](#custom-drivers)).
- Framework and version in the footer, and a Panels view with App Information (`artisan about`) plus driver panels.

**Output**

- Cards view: one card per echo, dump, query and return value, in execution order, with the source line.
- VarDumper-style collapsible trees; Eloquent models (attributes and relations), collections, Carbon dates, enums,
  closures and query builders rendered specially.
- SQL queries with pretty-printed SQL, bindings substituted and timings.
- Collision-style exceptions with a code snippet and a stack trace (vendor frames collapsed), and inline errors next
  to the failing line.
- Table Preview (search, CSV export, copy rows as PHP or JSON), Object Graph, and HTML Preview for views and mailables.
- A plain CLI mode (⇧⌘C) with PsySH-style text output.

**Editor**

- Monaco with PHP highlighting (no `<?php` needed), magic comments with inline values and timings, and a code
  coverage gutter that marks the lines that ran.
- Autocompletion and hover docs from the running application: PHP functions, project classes, facades, model
  columns, scopes and relations, driver variables and local variables.
- Import missing classes, prettify with Prettier (⌘P), Vim mode, font and zoom settings, word wrap, minimap.

**Workspace**

- Tabs with their own project, output mode and SQL toggle; session restore; a Get started tab with the sandbox,
  recent folders, Herd sites and an example script.
- History (⌘Y), snippets (⌘B, also shared per project in `.tinkerbox/snippets`), a log viewer (⌘L) and Open Anything
  (⇧⌘P) with fuzzy search everywhere.
- Open, save and watch `.php` files (re-run on change).
- PHP auto-detection (Herd, Homebrew, MAMP, XAMPP, Laragon, system, `PATH`) and a PHP binary per project.
- Laravel Herd integration: PHP binaries and aliases such as `php83`, per-version `php.ini`, and Herd sites.
- Built-in and custom themes, OS dark / light sync, customizable shortcuts, layout options and zen mode.
- A `tinkerbox` command-line helper, `tinkerbox://open?cwd=…` deep links and a single-instance window.
- Open dump locations and projects in your editor (VS Code, Cursor, PhpStorm, Sublime Text, Zed and others).

[`docs/FEATURES.md`](docs/FEATURES.md) is the full checklist, with how each feature is verified.

## Requirements

- macOS, Windows or Linux. Packages are configured for all three; development and testing happen on macOS.
- PHP 7.4 or newer (CLI). [Laravel Herd](https://herd.laravel.com) is supported, and Homebrew, MAMP, XAMPP, Laragon
  and system installations are detected too. You can pick a binary per project.
- Composer, only to install the Laravel Sandbox from inside the app (Herd's bundled Composer is used when present).
- To build from source: Node.js 22 or newer (22.12+) and npm.

## Install and run

From a clone of this repository:

```sh
npm install              # dependencies
npm run dev              # start the app with hot reload
```

Packaging:

```sh
npm run dist             # type-check, build and package for the current platform (electron-builder)
npm run dist:mac         # macOS packages (dmg + zip)
npm run dist:linux       # Linux packages (AppImage + deb)
npm run prepare:sandbox  # optional: bundle a ready-made Laravel Sandbox into the package
```

Without `prepare:sandbox`, the app installs the sandbox with Composer the first time you use it (Get started →
Laravel Sandbox → Install).

### Installing the app on macOS

```sh
npm run dist:mac
open dist/tinkerbox-0.1.1.dmg   # then drag Tinkerbox into Applications
```

Local builds are ad-hoc signed (no Apple Developer ID needed), so they open normally on the Mac that built them. If
you copy the `.dmg` to another Mac, macOS will warn about an unidentified developer: right-click the app → **Open**
once, or sign and notarize it with your own Developer ID (`mac.identity` in `electron-builder.yml`).

During `npm run dev` the Dock shows the Tinkerbox icon but the name "Electron" — that's Electron's development
runtime. The installed app is called Tinkerbox everywhere. Regenerate the icons from `build/icon.svg` with
`npm run icons`.

**Help → Install Command Line Tool…** adds a `tinkerbox` command, so `tinkerbox .` opens the current folder and
`tinkerbox file.php` opens a file in the running app.

### Installing the app on Linux

```sh
npm run dist:linux
sudo apt install ./dist/tinkerbox_0.1.1_amd64.deb   # Debian, Ubuntu and derivatives
```

The `.deb` puts the app in `/opt/Tinkerbox`, adds a Tinkerbox entry to the application menu and registers the
`tinkerbox://` link handler. On other distributions, run the AppImage instead:

```sh
chmod +x dist/Tinkerbox-0.1.1.AppImage
./dist/Tinkerbox-0.1.1.AppImage
```

AppImages need FUSE 2 (`libfuse2`, called `libfuse2t64` on Ubuntu 24.04 and later).

## Usage tips

### Magic comments

End a line with a magic comment to see a value next to it. Values update on every run, and loops show a hit count.

```php
$users = User::latest()->take(3)->get(); //?
$names = $users->pluck('name'); //? names          ← a label
$users; //?->count()                               ← show a method call's result, keep the statement as is
$user; //?->email                                  ← or a property
collect([1, 2, 3])/*?*/->map(fn ($n) => $n * 2);   ← inline: the value to the left of the comment
usleep(2000); /*?.*/                               ← seconds since the script started
```

`#?` works like `//?`, and `/*?->count()*/` works inline. ⇧⌘M adds a magic comment at the end of the current line.

### Custom drivers

A driver tells Tinkerbox how to recognise and boot a kind of project. Drop a PHP file with a subclass of
`Tinkerbox\Drivers\Driver` (or of a built-in driver such as `Tinkerbox\Drivers\LaravelDriver`) into
`<project>/.tinkerbox/drivers/` for one project, or `~/.config/tinkerbox/drivers/` for every project. Custom drivers
are checked before the built-in ones.

```php
<?php // .tinkerbox/drivers/WidgetDriver.php

use Tinkerbox\Drivers\Driver;
use Tinkerbox\Panels\Panel;

class WidgetDriver extends Driver
{
    public function id(): string { return 'widget'; }
    public function name(): string { return 'Widget'; }

    // File-system checks only: is this a Widget project?
    public function canBootstrap(string $projectPath): bool
    {
        return is_file($projectPath . '/widget.json');
    }

    // Boot the framework; the working directory is already the project.
    public function bootstrap(string $projectPath): void
    {
        require $projectPath . '/vendor/autoload.php';
        \Widget\App::boot($projectPath);
    }

    public function version(): ?string { return 'Widget ' . \Widget\App::VERSION; }   // footer label

    // Variables available in the editor (and in autocompletion).
    public function variables(): array { return ['widget' => \Widget\App::instance()]; }

    // Extra entries for the Panels view.
    public function panels(string $projectPath): array
    {
        return [Panel::make('Widget')->section('Status', ['Mode' => 'local'])->toArray()];
    }

    public function logsPath(string $projectPath): ?string { return 'storage/logs'; }   // for the log viewer
}
```

Other hooks: `listenForQueries()` (report SQL to the query cards), `afterRun()`, `prettyErrors()`, `files()` and
`models()` (for autocompletion). The full contract is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (§1.7).

### Docker containers

**File → Open Docker Container…** (also on the Get started tab) runs code inside a container that is already running,
such as a Laravel Sail or docker compose app service. Pick the container and Tinkerbox fills in the project path from
its working directory and the host folder from the matching bind mount. Each run is `docker exec -i <container> php`
with the runner on stdin, so nothing is installed in the container or written to the project.

**File → Open Docker Compose Project…** starts from a project folder instead. Tinkerbox reads its compose file
(`compose.yaml`, `docker-compose.yml`, `COMPOSE_FILE` in `.env`…) with `docker compose config`, lists the services
and suggests the one that runs your app. A stopped service can be started from the form (`docker compose up -d
<service>`). The connection remembers the compose project and service, so it keeps working when the container is
recreated under another name.

- PHP binary: `php` on the container's PATH unless you set another one.
- User: optional, for example `sail` or `www-data` when files must be written as that user.
- Host folder: the folder on this machine that is mounted into the container. File links in the output open in your
  editor through it. Without one, those links can't be opened.
- Stop and timeouts end the PHP process inside the container too.
- Global custom drivers are read from `~/.config/tinkerbox/drivers` inside the container. Project drivers in
  `.tinkerbox/drivers` work as usual.

Tinkerbox looks for `docker` on PATH and in the usual Docker Desktop, OrbStack and Homebrew folders. Set
`TINKERBOX_DOCKER` to use another CLI with the same `exec` flags, such as `podman`.

### SSH servers

**File → Open SSH Server…** runs code on a server with your own `ssh` setup: keys, the SSH agent and the hosts in
`~/.ssh/config` (they are listed in the form). Tinkerbox never asks for or stores a password, so the server must
accept your key; run `ssh <host>` once in a terminal first to accept its host key. Each run sends the runner over the
connection to `php` on the server, in the project path you set. Nothing is installed on the server.

- Runs after the first reuse the same SSH connection for 60 seconds, so they start without a new login (not on
  Windows).
- Stop and timeouts end the PHP process on the server too.
- PHP binary: `php` on the server's PATH unless you set another one, such as `/usr/bin/php8.3`.
- Local folder: an optional checkout of the same project on this machine, so file links in the output open in your
  editor.

#### Through AWS Session Manager

Pick **AWS Session Manager** at the top of the same form to reach an EC2 instance with `aws ssm start-session`
instead of ssh. The server needs the SSM agent, and this computer needs the AWS CLI and its Session Manager plugin.
No SSH key or open port is involved.

- Instance: an instance id (`i-…`) or the value of the instance's Name tag. When no running instance has that exact
  tag, **Test** offers the close ones (`staging` finds `StagingWeb01`); click one to use it.
- Saved servers: the Session Manager servers you connected to before are listed in the form. Click one to fill in
  its settings, and **Connect** opens it again. The bin icon deletes one, after asking; close its tabs first.

**Copy config** and **Paste config**, next to the SSH / Session Manager switch, turn a server's settings into a small
JSON block and back, for sharing them in a password manager note or a wiki. The block holds no credentials, and the
local folder is left out:

```json
{
  "kind": "tinkerbox-server",
  "version": 1,
  "name": "staging",
  "via": "ssm",
  "host": "StagingWeb01",
  "path": "/var/www/app/current",
  "aws": { "profile": "work", "region": "us-east-1", "vault": true },
  "runAs": "www-data"
}
```
- AWS profile and region: from `~/.aws/config`. Tick **Use aws-vault** to get credentials with `aws-vault exec`; it
  asks for an MFA code in a dialog.
- Session document: one that starts the shell as a given user, if your account has one. Empty uses the account's
  default shell.
- Run PHP as: a user to switch to with `sudo -n -u`, such as `www-data`.

Each run opens a new session, which takes a few seconds before PHP starts. Stop and timeouts end the session, and
PHP with it.

### Production connections

Tick **Production** in a project's connection or PHP settings to mark it as a live system. Its tabs and the footer
turn red, and Tinkerbox asks before each run. Auto-evaluate and re-running on file changes don't run on it silently.

### MCP server

Tinkerbox can let coding agents such as Claude Code run PHP in your projects. Turn on **Settings → Advanced → MCP
server**, then run the command shown there once, for example:

```sh
claude mcp add --transport http --scope user tinkerbox http://127.0.0.1:47474/mcp --header "Authorization: Bearer <token>"
```

The agent works through the app rather than behind your back. It opens a tab with the code it wants to run, in the
right project (local folder, Docker container, SSH server, the Laravel Sandbox or plain PHP), and you review it, edit
it if you like and press Run. The agent then reads the result from the tab: echo output, dumps, SQL queries,
exceptions and the return value, the same text Copy output gives you. A small robot icon marks a tab an agent filled
until you edit or run it.

**Agents can run code** decides whether the agent may also run code itself:

- **No, I run it** (default): the agent prepares tabs and waits for you to run them.
- **After I confirm**: the agent can run a tab, or run code without a tab, after you say yes to each run.
- **Without asking**: the agent runs code freely. Projects marked as production still ask.

The agent can also check a project's PHP and framework version and read its log files.

- The server listens on 127.0.0.1 only, and every request needs the token from Settings. Requests from web pages are
  refused. **New token** replaces it; tools set up with the old one stop working.
- Runs show up in History like your own.
- The code runs for real against the project's database and services, like code you type.

### Project snippets

Snippets in `<project>/.tinkerbox/snippets/*.php` show up in the Snippets modal (⌘B) and in Open Anything for
everyone who opens the project. A docblock sets the label and description:

```php
<?php
/**
 * @label Count users
 * @description How many users signed up today
 */
User::whereDate('created_at', today())->count();
```

## How it works

The main process combines the PHP runner (`resources/php`) and your code into one self-contained script and writes
it to a fresh `php` process's stdin. The runner boots the project through its driver, runs the code, and prints one
JSON envelope that the app parses and renders. The renderer (Vue 3, Pinia, Monaco) talks to the main process through
a typed IPC bridge defined in `src/shared`.

```
src/main/        Electron main process: execution, PHP detection, sandbox, settings, menus, CLI and deep links
src/preload/     the window.tinkerbox bridge
src/renderer/    Vue 3 UI: tabs, Monaco editor, output, modals
src/shared/      types and IPC contracts shared by both sides
resources/php/   the PHP runner, dumper, drivers and introspection (PHP 7.4 – 8.5)
```

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (runner, drivers, execution) and
[`docs/RENDERER.md`](docs/RENDERER.md) (renderer APIs).

## Testing

```sh
npm run typecheck                                       # TypeScript (main, preload, renderer)
npx vitest run                                          # unit tests
php -d xdebug.mode=off tests/php/run.php                # PHP runner, dumper and driver tests (any PHP 7.4 – 8.5)
npx electron-vite build && node tests/e2e/smoke.mjs     # end-to-end test of the built app (Playwright)
```

The Laravel integration tests (PHP suite, unit tests and end-to-end test) need a real Laravel app. Point
`TINKERBOX_TEST_LARAVEL` at one — they skip when it's unset:

```sh
composer create-project laravel/laravel /tmp/demo-app
export TINKERBOX_TEST_LARAVEL=/tmp/demo-app
```

The project is used **read-only**: only side-effect-free code runs in it, and the end-to-end test fails if any of
its files change. The end-to-end test runs the app with an isolated profile and writes screenshots to
`tests/e2e/screenshots`.

## Roadmap

Code runs through the local transport (a PHP child process), the Docker transport (`docker exec` into a running
container) or the SSH transport (the system `ssh` client). Execution goes through a small `Transport` interface
(`src/main/execution/transport.ts`), so other remote targets can be added as new transports without changing the
runner, the data modes or the UI:

- Kubernetes transport (run inside a pod)

## License

[MIT](LICENSE) © 2026 Haris Shah
