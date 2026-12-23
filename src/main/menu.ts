import { app, Menu, type MenuItemConstructorOptions } from "electron";

type Actions = { ask: () => void; toggleChat: () => void; switchPane: () => void; open: () => void; openSettings: () => void };

export function installMenu({ ask, toggleChat, switchPane, open, openSettings }: Actions) {
  const mac = process.platform === "darwin";
  const settings: MenuItemConstructorOptions = { label: "Settings…", accelerator: "CmdOrCtrl+,", click: openSettings };
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: "about" },
      { type: "separator" },
      settings,
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [appMenu] : []),
    {
      label: "File",
      submenu: [
        { label: "Open…", accelerator: "CmdOrCtrl+O", click: open },
        ...(mac
          ? [{ role: "recentDocuments", submenu: [{ role: "clearRecentDocuments" }] } satisfies MenuItemConstructorOptions]
          : [settings, { type: "separator" } as const, { role: "quit" } as const]),
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Ask About the Selection", accelerator: "CmdOrCtrl+Alt+K", click: ask },
        { label: "Switch Between Editor and Chat", accelerator: "CmdOrCtrl+Alt+Shift+K", click: switchPane },
        { label: "Show or Hide Chat", accelerator: "CmdOrCtrl+Shift+\\", click: toggleChat },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } satisfies MenuItemConstructorOptions]),
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
