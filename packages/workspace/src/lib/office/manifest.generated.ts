// Written by `pnpm --filter @instrument-org/workspace script:refresh-office-manifest <version>`,
// which reads each original's size and hash from TDF's archive, and
// `script:repack-office --pin`, which makes the repacks.

export const OFFICE_MANIFEST = {
  "artifacts": {
    "darwin-arm64": {
      "original": {
        "bytes": 297813809,
        "file": "LibreOffice_26.2.7.3_MacOS_aarch64.dmg",
        "folder": "mac/aarch64",
        "sha256": "58601808ae2b919c82dc7c4d6a26389de0e167f344ca48e5b6c9189218eb95ae"
      },
      "repack": {
        "bytes": 109793276,
        "file": "LibreOffice_26.2.7.3_MacOS_aarch64-722deadd.tar.zst",
        "sha256": "722deadd703fe9389ce23c2dcbc281ffaf1e07b87dd317fc6a0298d952523433"
      }
    },
    "darwin-x64": {
      "original": {
        "bytes": 308070986,
        "file": "LibreOffice_26.2.7.3_MacOS_x86-64.dmg",
        "folder": "mac/x86_64",
        "sha256": "26a830205c617cc624b2a83783ef46434a4d6c337c3a873f79c43012171f83de"
      },
      "repack": {
        "bytes": 118938185,
        "file": "LibreOffice_26.2.7.3_MacOS_x86-64-1c18e191.tar.zst",
        "sha256": "1c18e1911019079099bea2e9d5c3980f5ee8e769db4467b0d4b7b82754540295"
      }
    },
    "linux-arm64": {
      "original": {
        "bytes": 207217464,
        "file": "LibreOffice_26.2.7.3_Linux_aarch64_deb.tar.gz",
        "folder": "deb/aarch64",
        "sha256": "d871da75fe387f9dab5acb7569d46d1098835c25b53695c89152f5194ad34411"
      },
      "repack": {
        "bytes": 119413457,
        "file": "LibreOffice_26.2.7.3_Linux_aarch64-41657b8a.tar.zst",
        "sha256": "41657b8aac24ca37a47e13bb12a6d7f5dfc3a38c69feb06c08b39af8f8b8372c"
      }
    },
    "linux-x64": {
      "original": {
        "bytes": 218569368,
        "file": "LibreOffice_26.2.7.3_Linux_x86-64_deb.tar.gz",
        "folder": "deb/x86_64",
        "sha256": "8cd04a88396a9230264ff784ec89cc090cbfd0960c192483ba2b80fa53939416"
      },
      "repack": {
        "bytes": 124820841,
        "file": "LibreOffice_26.2.7.3_Linux_x86-64-84feafb7.tar.zst",
        "sha256": "84feafb70ceb1a90b1bccaeb334876923d5fc2da6e1b6ceb44ad4bfe635dab6d"
      }
    },
    "win32-arm64": {
      "original": {
        "bytes": 359571456,
        "file": "LibreOffice_26.2.7.3_Win_aarch64.msi",
        "folder": "win/aarch64",
        "sha256": "2dde2f3564a0df375070395b7bf3a93c65b144100f2892eb112082ac1476cab2"
      },
      "repack": {
        "bytes": 135981080,
        "file": "LibreOffice_26.2.7.3_Win_aarch64-1ad85bda.tar.zst",
        "sha256": "1ad85bda588b571db9dcc6256348e3aac47f1edcee620d43a2d34597773ff943"
      }
    },
    "win32-x64": {
      "original": {
        "bytes": 373121024,
        "file": "LibreOffice_26.2.7.3_Win_x86-64.msi",
        "folder": "win/x86_64",
        "sha256": "480fecf759fc6393bd614fbf43753eb95a8198fc1a065d41b727e3b664cd1e59"
      },
      "repack": {
        "bytes": 146086491,
        "file": "LibreOffice_26.2.7.3_Win_x86-64-50268d68.tar.zst",
        "sha256": "50268d6854ca8c65c9da32aab95360f703608beda2b9aa1488fba3456fb9f531"
      }
    }
  },
  "version": "26.2.7.3"
} as const;
