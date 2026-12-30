# Contributing to Dialog Admin

Bug reports, ideas and pull requests are welcome, and are answered as time allows.

## Bugs

Open an [issue](https://github.com/DialogPM/admin/issues) with what you did, what happened and what you
expected, the version of the app and of your server, and your system. Leave out account numbers, recovery phrases, keys and
messages.

## Security problems

Do not open a public issue. Write to [info@dialog.pm](mailto:info@dialog.pm) with the steps to
reproduce the problem, and give us time to fix it before you publish it.

## Build and test

Needs Node 22 with pnpm, Rust, and the
[system packages of Tauri 2](https://tauri.app/start/prerequisites/).

```
pnpm install
pnpm dev:mock           # the interface in a browser, with made-up data and no server
pnpm tauri build        # installers in target/release/bundle/
```

Before you open a pull request, run the same checks as the build workflow:

```
pnpm typecheck
pnpm lint
cargo test --locked
```

## Pull requests

Keep a pull request to one change and say why it is needed. For something large, open an issue
first, so that the work is not done in vain.

The server side of the admin API is in
[DialogPM/backend](https://github.com/DialogPM/backend) (`server-rs/src/admin/`): a change that needs
both takes a pull request in each. [docs/ADMIN-API.md](docs/ADMIN-API.md) describes the API.

## Contributor License Agreement

Before a first pull request is merged, everyone who wrote part of it signs the
[Contributor License Agreement](CLA.md). You keep the copyright in your work; you allow the owner of
Dialog to use it and to license it to others under any licence, including proprietary ones.

To sign, read it and post this exact sentence as a comment on your pull request:

```
I have read the CLA Document and I hereby sign the CLA
```

The check named `CLA` then passes. You sign once in each repository, and again only if the agreement
changes. The commits must carry an e-mail address linked to your GitHub account. If part of the
work is not yours, name its source and licence in the pull request.
