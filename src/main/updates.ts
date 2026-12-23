import { once } from "node:events";
import { app, autoUpdater, Notification } from "electron";
import electronUpdater from "electron-updater";

async function update() {
  const found = await electronUpdater.autoUpdater.checkForUpdates();
  if (!found?.downloadPromise) return;
  await Promise.all([found.downloadPromise, process.platform === "darwin" && once(autoUpdater, "update-downloaded")]);
  new Notification({ title: "An update is ready", body: `${app.name} ${found.updateInfo.version} installs when you quit.` }).show();
}

export function checkForUpdates() {
  if (app.isPackaged) update().catch((error) => console.error("The update did not finish.", error));
}
