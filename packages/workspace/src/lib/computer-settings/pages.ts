/** A page of the system's own Settings, for whatever no setting here covers. */
export interface SettingsPage {
  link: string;
  name: string;
}

const mac = (name: string, pane: string): SettingsPage => ({
  link: `x-apple.systempreferences:${pane}`,
  name,
});

const windows = (name: string, page: string): SettingsPage => ({
  link: `ms-settings:${page}`,
  name,
});

/** The pages of System Settings, each by its extension's bundle id. */
export const MAC_SETTINGS_PAGES: readonly SettingsPage[] = [
  mac("Accessibility", "com.apple.Accessibility-Settings.extension"),
  mac("Appearance", "com.apple.Appearance-Settings.extension"),
  mac("Battery", "com.apple.Battery-Settings.extension"),
  mac("Bluetooth", "com.apple.BluetoothSettings"),
  mac("Control Center", "com.apple.ControlCenter-Settings.extension"),
  mac("Date & Time", "com.apple.Date-Time-Settings.extension"),
  mac("Desktop & Dock", "com.apple.Desktop-Settings.extension"),
  mac("Displays", "com.apple.Displays-Settings.extension"),
  mac("Focus", "com.apple.Focus-Settings.extension"),
  mac("Keyboard", "com.apple.Keyboard-Settings.extension"),
  mac("Language & Region", "com.apple.Localization-Settings.extension"),
  mac("Lock Screen", "com.apple.Lock-Screen-Settings.extension"),
  mac("Login Items", "com.apple.LoginItems-Settings.extension"),
  mac("Mouse", "com.apple.Mouse-Settings.extension"),
  mac("Network", "com.apple.Network-Settings.extension"),
  mac("Notifications", "com.apple.Notifications-Settings.extension"),
  mac("Printers & Scanners", "com.apple.Print-Scan-Settings.extension"),
  mac("Privacy & Security", "com.apple.settings.PrivacySecurity.extension"),
  mac("Sharing", "com.apple.Sharing-Settings.extension"),
  mac("Software Update", "com.apple.Software-Update-Settings.extension"),
  mac("Sound", "com.apple.Sound-Settings.extension"),
  mac("Storage", "com.apple.settings.Storage"),
  mac("Trackpad", "com.apple.Trackpad-Settings.extension"),
  mac("Users & Groups", "com.apple.Users-Groups-Settings.extension"),
  mac("Wallpaper", "com.apple.Wallpaper-Settings.extension"),
  mac("Wi-Fi", "com.apple.wifi-settings-extension"),
];

/** The pages of Windows' Settings, by Microsoft's list of `ms-settings:` addresses. */
export const WINDOWS_SETTINGS_PAGES: readonly SettingsPage[] = [
  windows("Accessibility", "easeofaccess"),
  windows("Background", "personalization-background"),
  windows("Bluetooth & devices", "bluetooth"),
  windows("Colors", "colors"),
  windows("Date & time", "dateandtime"),
  windows("Default apps", "defaultapps"),
  windows("Display", "display"),
  windows("Focus", "quiethours"),
  windows("Installed apps", "appsfeatures"),
  windows("Language & region", "regionlanguage"),
  windows("Lock screen", "lockscreen"),
  windows("Mouse", "mousetouchpad"),
  windows("Network & internet", "network"),
  windows("Notifications", "notifications"),
  windows("Power & battery", "powersleep"),
  windows("Printers & scanners", "printers"),
  windows("Privacy & security", "privacy"),
  windows("Sound", "sound"),
  windows("Startup apps", "startupapps"),
  windows("Storage", "storagesense"),
  windows("Taskbar", "taskbar"),
  windows("Touchpad", "devices-touchpad"),
  windows("Typing", "typing"),
  windows("Windows Update", "windowsupdate"),
  windows("Wi-Fi", "network-wifi"),
];
