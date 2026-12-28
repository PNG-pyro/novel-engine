{ bubblewrap, jq, lib, stdenv, buildNpmPackage, nodejs_22, electron_44-bin, fetchurl, pandoc, makeDesktopItem }:
let
  inherit (builtins.fromJSON (builtins.readFile ./package.json)) version;
  electronVersion = (builtins.fromJSON (builtins.readFile ./package-lock.json)).packages."node_modules/electron".version;
  arch = if stdenv.hostPlatform.isAarch64 then "arm64" else "x64";
  zipName = "electron-v${electronVersion}-linux-${arch}.zip";
  electronZip = fetchurl {
    url = "https://github.com/electron/electron/releases/download/v${electronVersion}/${zipName}";
    # From node_modules/electron/checksums.json
    sha256 = {
      x64 = "12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d";
      arm64 = "34f0aa414768e9703a00dc64fcd9e318ed4a65fa182e4ccac5e6b2e86c1121a8";
    }.${arch};
  };
  resources = buildNpmPackage {
    pname = "novel-engine-resources";
    inherit version;
    src = lib.fileset.toSource {
      root = ./.;
      fileset = lib.fileset.unions [
        ./src ./agents ./assets ./docs ./resources/export ./package.json ./package-lock.json
        ./forge.config.ts ./forge.env.d.ts ./tsconfig.json ./index.html
        ./vite.main.config.mts ./vite.preload.config.mts ./vite.renderer.config.mts
      ];
    };
    nodejs = nodejs_22;
    npmDepsHash = "sha256-T6t5YlR9dJq2GMQQCmrbpIHPtcmLp7VTBh+5ivep4x8=";
    npmRebuildFlags = [ "--ignore-scripts" ];
    env.ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
    npmBuildScript = "package";
    preBuild = ''
      mkdir -p resources/pandoc "$TMPDIR/electron"
      export NOVEL_ENGINE_ELECTRON_ZIP_DIR="$TMPDIR/electron"
      ln -s ${electronZip} "$TMPDIR/electron/${zipName}"
    '';
    installPhase = ''
      mkdir -p "$out"
      cp -r out/*-linux-${arch}/resources/. "$out/"
      mkdir -p "$out/pandoc"
      ln -s ${lib.getExe pandoc} "$out/pandoc/pandoc-linux-${arch}"
      test -s "$out/app.asar"
    '';
    dontFixup = true;
  };
  renameExecutable = builtins.replaceStrings
    [ "$out/libexec/electron/electron" "$out/bin/electron" ]
    [ "$out/libexec/electron/novel-engine" "$out/bin/novel-engine" ];
  desktop = makeDesktopItem {
    name = "novel-engine";
    desktopName = "Novel Engine";
    exec = "novel-engine";
    icon = "novel-engine";
    categories = [ "Office" "TextEditor" ];
    startupWMClass = "novel-engine";
  };
in
# Keep nixpkgs' Linux library paths and GTK wrapper while using Forge's exact Electron.
electron_44-bin.overrideAttrs (old: {
  pname = "novel-engine";
  inherit version;
  src = electronZip;
  installPhase = old.installPhase + ''
    cd "$out/libexec/electron"
    mv electron novel-engine
    mkdir -p novel-engine-tools
    ln -s ${bubblewrap}/bin/bwrap novel-engine-tools/bwrap
    ln -s ${lib.getExe jq} novel-engine-tools/jq
    rm resources/default_app.asar
    # Electron treats app.asar as a virtual directory and cannot resolve an archive symlink.
    cp ${resources}/app.asar resources/
    # The native SQLite addon needs its own runtime path when loaded by Electron.
    addon=app.asar.unpacked/node_modules/better-sqlite3/prebuilds/linux-${arch}.node
    install -Dm755 "${resources}/$addon" "resources/$addon"
    patchelf --set-rpath "${lib.makeLibraryPath [ stdenv.cc.cc ]}" "resources/$addon"
    ln -s ${resources}/{agents,docs,export,pandoc,window-icon.png} resources/
    mkdir -p "$out/share"
    ln -s ${desktop}/share/applications "$out/share/applications"
    install -Dm644 ${./assets/icon.png} "$out/share/pixmaps/novel-engine.png"
  '';
  preFixup = renameExecutable old.preFixup;
  postFixup = renameExecutable old.postFixup;
  meta = {
    description = "AI-assisted novel writing studio";
    license = lib.licenses.agpl3Only;
    mainProgram = "novel-engine";
    platforms = [ "x86_64-linux" "aarch64-linux" ];
  };
})
