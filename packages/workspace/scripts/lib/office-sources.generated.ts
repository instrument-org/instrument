// Written by `pnpm --filter @instrument-org/workspace script:refresh-office-manifest <version>`.

export const OFFICE_SOURCES = [
  {
    "file": "libreoffice-26.2.7.3.tar.xz",
    "sha256": "61e16d05d18a55c9dcbca84836e1204d73a674fdda2cc62e8ca06032a0c7c4e4",
    "url": "https://download.documentfoundation.org/libreoffice/src/26.2.7/libreoffice-26.2.7.3.tar.xz"
  },
  {
    "file": "libreoffice-translations-26.2.7.3.tar.xz",
    "sha256": "7ce3b23ff8176e7cb1063570410ac0d1d3036208e90bdd7d30d7e7805e0eb9b9",
    "url": "https://download.documentfoundation.org/libreoffice/src/26.2.7/libreoffice-translations-26.2.7.3.tar.xz"
  },
  {
    "file": "libreoffice-dictionaries-26.2.7.3.tar.xz",
    "sha256": "b24177d87192132c97814245596ea13722005a2a827637059166d4bf61dc80e9",
    "url": "https://download.documentfoundation.org/libreoffice/src/26.2.7/libreoffice-dictionaries-26.2.7.3.tar.xz"
  },
  {
    "file": "culmus-0.140.tar.gz",
    "sha256": "6daed104481007752a76905000e71c0093c591c8ef3017d1b18222c277fc52e3",
    "url": "https://dev-www.libreoffice.org/src/culmus-0.140.tar.gz"
  },
  {
    "file": "liberation-narrow-fonts-ttf-1.07.6.tar.gz",
    "sha256": "8879d89b5ff7b506c9fc28efc31a5c0b954bbe9333e66e5283d27d20a8519ea3",
    "url": "https://dev-www.libreoffice.org/src/liberation-narrow-fonts-ttf-1.07.6.tar.gz"
  },
  {
    "file": "gpgme-1.24.3.tar.bz2",
    "sha256": "bfc17f5bd1b178c8649fdd918956d277080f33df006a2dc40acdecdce68c50dd",
    "url": "https://dev-www.libreoffice.org/src/gpgme-1.24.3.tar.bz2"
  },
  {
    "file": "ba2930200c9f019c2d93a8c88c651a0f-flow-engine-0.9.4.zip",
    "sha256": "233f66e8d25c5dd971716d4200203a612a407649686ef3b52075d04b4c9df0dd",
    "url": "https://dev-www.libreoffice.org/src/ba2930200c9f019c2d93a8c88c651a0f-flow-engine-0.9.4.zip"
  },
  {
    "file": "d8bd5eed178db6e2b18eeed243f85aa8-flute-1.1.6.zip",
    "sha256": "1b5b24f7bc543c0362b667692f78db8bab4ed6dafc6172f104d0bd3757d8a133",
    "url": "https://dev-www.libreoffice.org/src/d8bd5eed178db6e2b18eeed243f85aa8-flute-1.1.6.zip"
  },
  {
    "file": "eeb2c7ddf0d302fba4bfc6e97eac9624-libbase-1.1.6.zip",
    "sha256": "75c80359c9ce343c20aab8a36a45cb3b9ee7c61cf92c13ae45399d854423a9ba",
    "url": "https://dev-www.libreoffice.org/src/eeb2c7ddf0d302fba4bfc6e97eac9624-libbase-1.1.6.zip"
  },
  {
    "file": "3bdf40c0d199af31923e900d082ca2dd-libfonts-1.1.6.zip",
    "sha256": "e0531091787c0f16c83965fdcbc49162c059d7f0c64669e7f119699321549743",
    "url": "https://dev-www.libreoffice.org/src/3bdf40c0d199af31923e900d082ca2dd-libfonts-1.1.6.zip"
  },
  {
    "file": "3404ab6b1792ae5f16bbd603bd1e1d03-libformula-1.1.7.zip",
    "sha256": "5826d1551bf599b85742545f6e01a0079b93c1b2c8434bf409eddb3a29e4726b",
    "url": "https://dev-www.libreoffice.org/src/3404ab6b1792ae5f16bbd603bd1e1d03-libformula-1.1.7.zip"
  },
  {
    "file": "db60e4fde8dd6d6807523deb71ee34dc-liblayout-0.2.10.zip",
    "sha256": "e1fb87f3f7b980d33414473279615c4644027e013012d156efa538bc2b031772",
    "url": "https://dev-www.libreoffice.org/src/db60e4fde8dd6d6807523deb71ee34dc-liblayout-0.2.10.zip"
  },
  {
    "file": "97b2d4dba862397f446b217e2b623e71-libloader-1.1.6.zip",
    "sha256": "3d853b19b1d94a6efa69e7af90f7f2b09ecf302913bee3da796c15ecfebcfac8",
    "url": "https://dev-www.libreoffice.org/src/97b2d4dba862397f446b217e2b623e71-libloader-1.1.6.zip"
  },
  {
    "file": "8ce2fcd72becf06c41f7201d15373ed9-librepository-1.1.6.zip",
    "sha256": "abe2c57ac12ba45d83563b02e240fa95d973376de2f720aab8fe11f2e621c095",
    "url": "https://dev-www.libreoffice.org/src/8ce2fcd72becf06c41f7201d15373ed9-librepository-1.1.6.zip"
  },
  {
    "file": "f94d9870737518e3b597f9265f4e9803-libserializer-1.1.6.zip",
    "sha256": "05640a1f6805b2b2d7e2cb9c50db9a5cb084e3c52ab1a71ce015239b4a1d4343",
    "url": "https://dev-www.libreoffice.org/src/f94d9870737518e3b597f9265f4e9803-libserializer-1.1.6.zip"
  },
  {
    "file": "ace6ab49184e329db254e454a010f56d-libxml-1.1.7.zip",
    "sha256": "7d2797fe9f79a77009721e3f14fa4a1dec17a6d706bdc93f85f1f01d124fab66",
    "url": "https://dev-www.libreoffice.org/src/ace6ab49184e329db254e454a010f56d-libxml-1.1.7.zip"
  },
  {
    "file": "39bb3fcea1514f1369fcfc87542390fd-sacjava-1.3.zip",
    "sha256": "085f2112c51fa8c1783fac12fbd452650596415121348393bb51f0f7e85a9045",
    "url": "https://dev-www.libreoffice.org/src/39bb3fcea1514f1369fcfc87542390fd-sacjava-1.3.zip"
  },
  {
    "file": "libassuan-3.0.2.tar.bz2",
    "sha256": "d2931cdad266e633510f9970e1a2f346055e351bb19f9b78912475b8074c36f6",
    "url": "https://dev-www.libreoffice.org/src/libassuan-3.0.2.tar.bz2"
  },
  {
    "file": "libgpg-error-1.61.tar.bz2",
    "sha256": "7a85413f2bc354f4f8aa832b718af122e48965e9e0eb9012ee659c13c6385c93",
    "url": "https://dev-www.libreoffice.org/src/libgpg-error-1.61.tar.bz2"
  },
  {
    "file": "26b3e95ddf3d9c077c480ea45874b3b8-lp_solve_5.5.tar.gz",
    "sha256": "171816288f14215c69e730f7a4f1c325739873e21f946ff83884b350574e6695",
    "url": "https://dev-www.libreoffice.org/src/26b3e95ddf3d9c077c480ea45874b3b8-lp_solve_5.5.tar.gz"
  },
  {
    "file": "mariadb-connector-c-3.3.21-src.tar.gz",
    "sha256": "720245934c8f2582a1b2d85bfafad6d42f1a07d4d5de8062f5dc2841a8843a39",
    "url": "https://dev-www.libreoffice.org/src/mariadb-connector-c-3.3.21-src.tar.gz"
  },
  {
    "file": "poppler-26.06.0.tar.xz",
    "sha256": "4cb4e5a3dc8cb5eec751c8a23c8ba19f61f96dedc0cd07d2aee6b0c8e2cf6ba4",
    "url": "https://dev-www.libreoffice.org/src/poppler-26.06.0.tar.xz"
  },
  {
    "file": "poppler-data-0.4.12.tar.gz",
    "sha256": "c835b640a40ce357e1b83666aabd95edffa24ddddd49b8daff63adb851cdab74",
    "url": "https://dev-www.libreoffice.org/src/poppler-data-0.4.12.tar.gz"
  }
] as const;
