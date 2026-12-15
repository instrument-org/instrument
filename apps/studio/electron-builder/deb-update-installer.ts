import {
  APP_EXECUTABLE,
  APP_NAME,
  APP_PRODUCT_NAME,
  DEB_UPDATE_INSTALLER,
} from "@instrument-org/shared";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Where the Debian package puts the app: electron-builder's install prefix and
// the product name.
const installDir = `/opt/${APP_PRODUCT_NAME}`;

/**
 * The script the app hands a downloaded update to through pkexec. It installs
 * only a package file named by an absolute path; `dpkg -i` can stop short of
 * configuring the package, and the `apt-get` repair is what finishes it.
 */
function debUpdateInstallerScript() {
  return `#!/bin/sh
# Installs a downloaded ${APP_NAME} update. The app runs this as root through
# pkexec, and the polkit action ${DEB_UPDATE_INSTALLER.action} is what the
# password prompt says.
set -u
case "\${1:-}" in
  /*.deb) ;;
  *) echo "usage: $0 /path/to/update.deb" >&2; exit 64 ;;
esac
dpkg -i "$1" || apt-get install -f -y
`;
}

/**
 * The polkit action for that script. pkexec matches it by the script's path,
 * so the prompt says this message instead of the command line it runs.
 */
function debUpdateInstallerPolicy() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE policyconfig PUBLIC "-//freedesktop//DTD PolicyKit Policy Configuration 1.0//EN"
  "http://www.freedesktop.org/standards/PolicyKit/1/policyconfig.dtd">
<policyconfig>
  <vendor>${APP_NAME}</vendor>
  <icon_name>${APP_EXECUTABLE}</icon_name>
  <action id="${DEB_UPDATE_INSTALLER.action}">
    <description>Install an ${APP_NAME} update</description>
    <message>Authentication is required to install an ${APP_NAME} update</message>
    <defaults>
      <allow_any>auth_admin</allow_any>
      <allow_inactive>auth_admin</allow_inactive>
      <allow_active>auth_admin</allow_active>
    </defaults>
    <annotate key="org.freedesktop.policykit.exec.path">${installDir}/resources/${DEB_UPDATE_INSTALLER.file}</annotate>
  </action>
</policyconfig>
`;
}

/**
 * The installer and its polkit action as fpm `source=destination` arguments,
 * written where fpm can read them. Only the Debian package takes them: the
 * other Linux packages update through electron-updater's own command.
 */
export function debUpdateInstallerFiles() {
  const dir = mkdtempSync(path.join(tmpdir(), `${APP_EXECUTABLE}-deb-`));
  const script = path.join(dir, DEB_UPDATE_INSTALLER.file);
  writeFileSync(script, debUpdateInstallerScript());
  // fpm keeps the source's mode, and the package's files are root's.
  chmodSync(script, 0o755);
  const policy = path.join(dir, `${DEB_UPDATE_INSTALLER.action}.policy`);
  writeFileSync(policy, debUpdateInstallerPolicy());
  return [
    `${script}=${installDir}/resources/${DEB_UPDATE_INSTALLER.file}`,
    `${policy}=/usr/share/polkit-1/actions/${DEB_UPDATE_INSTALLER.action}.policy`,
  ];
}
