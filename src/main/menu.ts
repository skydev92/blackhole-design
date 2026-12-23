import { app, Menu, type MenuItemConstructorOptions } from "electron";

type Actions = {
  ask: () => void;
  toggleChat: () => void;
  switchPane: () => void;
  run: (command: string, byKey: boolean) => void;
  openSettings: () => void;
};

export function installMenu({ ask, toggleChat, switchPane, run, openSettings }: Actions) {
  const mac = process.platform === "darwin";
  const settings: MenuItemConstructorOptions = { label: "Settings…", accelerator: "CmdOrCtrl+,", click: openSettings };
  const command = (label: string, id: string, accelerator: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: (_item, _window, { triggeredByAccelerator }) => run(id, triggeredByAccelerator ?? false),
  });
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
        command("New", "file.new", "CmdOrCtrl+N"),
        command("Open…", "file.open", "CmdOrCtrl+O"),
        { type: "separator" },
        command("Save", "file.save", "CmdOrCtrl+S"),
        command("Save As…", "file.saveAs", "CmdOrCtrl+Shift+S"),
        { type: "separator" },
        ...(mac
          ? [{ role: "recentDocuments", submenu: [{ role: "clearRecentDocuments" }] } satisfies MenuItemConstructorOptions]
          : [settings, { type: "separator" } as const, { role: "quit" } as const]),
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Ask About the Selection", accelerator: "CmdOrCtrl+L", click: ask },
        { label: "Switch Between Editor and Chat", accelerator: "CmdOrCtrl+Alt+Shift+L", click: switchPane },
        { label: "Show or Hide Chat", accelerator: "CmdOrCtrl+Alt+\\", click: toggleChat },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } satisfies MenuItemConstructorOptions]),
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
