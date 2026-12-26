# Tachiyomi Web server

A manga reader for the browser, based on Tachiyomi: the website, its server, and the runner that
runs Tachiyomi extensions. Run it on a computer or server, then open it from any browser, or from the
Android and Windows apps.

## On Windows (easiest)

You don't need this zip: download `TachiyomiWeb-Server-Setup-v….exe` from the same release and run it. It installs
the server with Node.js and Java included, and **TachiyomiWeb Server** (in the Start menu) makes your account, starts
the server and shows the addresses to open on your phone. Your data is kept in
`%LOCALAPPDATA%\TachiyomiWeb Server\data`.

## With Docker (recommended on Linux and NAS boxes)

```sh
docker compose up -d --build
docker exec -it tachiyomi-web node server/users.mjs add yourname   # asks for a password; the first account is an admin
```

Open http://localhost:8080 (or http://<this computer's address>:8080 from another device) and sign in.
Everything is kept in `./data`: accounts, synced libraries and extensions. Back that folder up.

**Add an account before you make the server reachable from the internet.** Without accounts the site
is open to anyone who can reach it.

## Without Docker

You need Node.js 22 or newer and Java 21.

```sh
cd app
node server/users.mjs add yourname
node server.mjs
```

Set `PORT` to use another port than 8080.

## Accounts

Everyone has their own library, history and reading progress. Admins add accounts, either in the app
(More → Settings → Account) or from a terminal:

```sh
node server/users.mjs list | add <name> [--admin] | passwd <name> | rename <old> <new> | admin <name> on|off | remove <name>
```

In Docker, put `docker exec -it tachiyomi-web` in front.

## Updating

Replace everything except `data/` with the new release, then run `docker compose up -d --build` again.

Source code and the full guide: https://github.com/KimochiDesu/TachiyomiWeb/blob/main/docs/setup.md
