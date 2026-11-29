# La CLI `visitas` (src/visitas.mjs y src/lib/), sin dependencias: Node 22 y el código, nada más.
{ lib, stdenvNoCC, makeWrapper, nodejs_22 }:

stdenvNoCC.mkDerivation {
  pname = "cli-visitas";
  version = "1.0.0";

  src = lib.fileset.toSource {
    root = ../src;
    fileset = lib.fileset.unions [
      ../src/visitas.mjs
      ../src/lib
    ];
  };

  nativeBuildInputs = [ makeWrapper ];
  dontConfigure = true;
  dontBuild = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/visitas
    cp visitas.mjs $out/lib/visitas/
    cp -r lib $out/lib/visitas/
    makeWrapper ${lib.getExe nodejs_22} $out/bin/visitas \
      --add-flags $out/lib/visitas/visitas.mjs
    runHook postInstall
  '';

  meta = {
    description = "visitas: las visitas de tus webs (Umami) desde la terminal, en solo lectura";
    license = lib.licenses.mit;
    mainProgram = "visitas";
    platforms = lib.platforms.linux ++ lib.platforms.darwin;
  };
}
