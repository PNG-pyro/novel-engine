{
  description = "Novel Engine desktop writing studio";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  outputs = { self, nixpkgs }:
    let
      each = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ];
    in {
      packages = each (system: let
        pkgs = nixpkgs.legacyPackages.${system};
        novel-engine = pkgs.callPackage ./package.nix { };
      in { inherit novel-engine; default = novel-engine; });

      devShells = each (system: let pkgs = nixpkgs.legacyPackages.${system}; in {
        default = pkgs.mkShell {
          packages = with pkgs; [ nodejs_22 bubblewrap jq python3 gnumake squashfsTools prefetch-npm-deps ];
        };
      });
    };
}
