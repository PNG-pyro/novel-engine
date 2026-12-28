## NixOS installation

This branch builds on [Crono141’s fork](https://github.com/Crono141/novel-engine) and adds [portable projects](#move-a-work-in-progress-to-another-computer). Use this branch on both machines for project ZIP support.

Run `nix run .` from this checkout, or use `nix build` and launch `./result/bin/novel-engine`. The package includes the desktop launcher, Electron and Pandoc. Install and sign in to your preferred AI provider separately.

For a NixOS system flake, add this input to your flake.nix file.

```nix
inputs.novel-engine.url = "github:PNG-pyro/novel-engine/novel-custom";
```

Pass `inputs` to your module through `specialArgs`, then include the package in your system configuration.

```nix
{ inputs, pkgs, ... }:
{
  environment.systemPackages = [
    inputs.novel-engine.packages.${pkgs.stdenv.hostPlatform.system}.default
  ];
}
```

For Home Manager, use the same package in `home.packages` with `inputs` available through `extraSpecialArgs`. To update, run `nix flake update novel-engine` in your configuration repository and rebuild as usual.

For development, `nix develop` supplies Node 22 and build tools. Run `npm ci`, then `npm test`. After changing dependencies, use `prefetch-npm-deps package-lock.json` to update `npmDepsHash` in `package.nix`. For a portable Linux build, run `npm run download-pandoc` and `npm run make`. Find the AppImage under `out/make/AppImage/`.

The Linux Nix package includes Bubblewrap and jq. The AppImage uses the host’s `bwrap` and `jq` on PATH. They are optional in Standard mode. Use **Settings → Permissions → Test sandbox** to check isolation on your machine.

## Move a work in progress to another computer

Save your edits and let active agents and revision runs finish. On **Your bookshelf**, open the book’s **⋯** menu and choose **Export project ZIP**. Copy the resulting file to the other computer. There, choose **Import → Novel Engine project ZIP** on the bookshelf. Use a build with project ZIP support on both computers.

The ZIP contains the entire saved book folder, including assets, archived files and pipeline progress, plus chats, summaries, tasks, tags, file versions, usage and word counts. Treat it as private. It is unencrypted. Import only projects you trust. Machine settings, provider logins, unsaved editor recovery, live sessions and the rest of a series stay behind.

An existing or archived book is preserved. A conflicting import gets a title such as *Dawn (Imported 2)*. This creates an independent copy each time. Catalog and publication ZIPs use different formats. Version 1 supports up to 19,999 book entries, 1 GiB uncompressed total and a 256 MiB manifest including history. Linked files must be replaced with ordinary files before export.

## Sync between computers

Use one computer at a time. Both need a build with **Settings → Profile → Folder sync**. The first portable AppImage release supports manual ZIP transfer only.

1. On the computer with the latest work, choose a private shared folder in Folder sync. Optionally check **Include author name and profile** on both machines.
2. Save edits, wait for agents to finish and fully quit Novel Engine. Wait for the new files in **Novel Engine Sync** to reach the other computer.
3. On the other computer, select the same folder, quit and reopen. If a book already exists from a manual transfer, choose **Use shared** to receive the first computer’s copy. **Use local** publishes this machine’s version on quit. **Skip** postpones the decision.
4. After setup, quit to publish changes and open to receive them. When offline, continue locally. Reconnect, reopen and quit to retry. A warning means the handoff is incomplete.

The folder contains unencrypted, numbered project ZIPs and optional author JSON files. Only use a folder you trust. Account credentials, provider settings, custom agents and series organization remain local. Matching uses the book folder name. Renames can appear as new books. Deletions and archiving stay local.

Older snapshots remain available through **Bookshelf → Import → Novel Engine project ZIP**. Before replacing a local copy, the app also keeps a dated backup in the application data directory under `sync-backups`. Backups and snapshots accumulate. Keep the latest revision for each book and the author profile in the shared folder. If two copies have the same highest revision, move one outside the folder and import it separately to compare. Disabling sync leaves existing files in place.
