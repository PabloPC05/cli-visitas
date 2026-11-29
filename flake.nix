{
  description = "cli-visitas: CLI sin dependencias para leer las visitas de tus webs en Umami";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  outputs =
    { self, nixpkgs }:
    let
      sistemas = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
    in
    {
      packages = nixpkgs.lib.genAttrs sistemas (
        sistema:
        let
          pkgs = nixpkgs.legacyPackages.${sistema};
        in
        rec {
          visitas = pkgs.callPackage ./nix/visitas.nix { };
          default = visitas;
        }
      );

      apps = nixpkgs.lib.genAttrs sistemas (sistema: rec {
        default = {
          type = "app";
          program = "${self.packages.${sistema}.default}/bin/visitas";
        };
        visitas = {
          type = "app";
          program = "${self.packages.${sistema}.visitas}/bin/visitas";
        };
      });
    };
}
