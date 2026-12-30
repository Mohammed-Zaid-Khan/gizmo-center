/** Settings tabs (plain module so the server page and the client view can both use it). */
export const SETTINGS_TABS = ["general", "areas", "team", "notifications"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const SETTINGS_TAB_LABELS: Record<SettingsTab, string> = { general: "General", areas: "Areas", team: "Team", notifications: "Notifications" };
