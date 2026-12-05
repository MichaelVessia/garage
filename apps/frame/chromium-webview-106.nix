{
  alsa-lib,
  at-spi2-atk,
  at-spi2-core,
  atk,
  autoPatchelfHook,
  cairo,
  cups,
  dbus,
  dejavu_fonts,
  expat,
  fetchurl,
  glib,
  gtk3,
  lib,
  libGL,
  libdrm,
  libgbm,
  libx11,
  libxcb,
  libxcomposite,
  libxdamage,
  libxext,
  libxfixes,
  libxkbcommon,
  libxrandr,
  libxshmfence,
  makeFontsConf,
  makeWrapper,
  mesa,
  nspr,
  nss,
  pango,
  stdenv,
  systemd,
  unzip,
}:
# Headless Chromium matching the frame's Android System WebView 106, for the Frame preflight.
# Playwright's archived Linux build; Chromium dlopens udev and GL, so the wrapper exposes them.
stdenv.mkDerivation {
  pname = "chromium-webview-106";
  version = "106.0.5249.30";
  src = fetchurl {
    url = "https://playwright.azureedge.net/builds/chromium/1024/chromium-linux.zip";
    hash = "sha256-NN0lOVd/HWFxa72ccKzEkrNk6OdCwAI+Njvi1VrcoyQ=";
  };
  nativeBuildInputs = [autoPatchelfHook makeWrapper unzip];
  buildInputs = [
    alsa-lib
    at-spi2-atk
    at-spi2-core
    atk
    cairo
    cups
    dbus
    expat
    glib
    gtk3
    libdrm
    libgbm
    libGL
    libxkbcommon
    mesa
    nspr
    nss
    pango
    systemd
    libx11
    libxcomposite
    libxdamage
    libxext
    libxfixes
    libxrandr
    libxcb
    libxshmfence
  ];
  # Optional Qt shims for the system print dialog; headless runs never load them.
  autoPatchelfIgnoreMissingDeps = ["libQt5Core.so.5" "libQt5Gui.so.5" "libQt5Widgets.so.5" "libQt6Core.so.6" "libQt6Gui.so.6" "libQt6Widgets.so.6"];
  unpackPhase = "unzip -q $src";
  installPhase = ''
    runHook preInstall
    mkdir -p $out/libexec $out/bin
    cp -r chrome-linux $out/libexec/
    makeWrapper $out/libexec/chrome-linux/chrome $out/bin/chromium-webview-106 \
      --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [systemd libGL]} \
      --set FONTCONFIG_FILE ${makeFontsConf {fontDirectories = [dejavu_fonts];}}
    runHook postInstall
  '';
}
