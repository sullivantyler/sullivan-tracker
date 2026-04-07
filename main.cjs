const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs/promises");
const { autoUpdater } = require("electron-updater");

const STORE_VERSION = 1;
const STORE_FILE_NAME = "projects.store.json";
const BACKUP_FILE_PREFIX = "sullivan-tracker-backup";

let mainWindow = null;
let updateReadyToInstall = false;

function getUserDataDir() {
  return app.getPath("userData");
}

function getStorePath() {
  return path.join(getUserDataDir(), STORE_FILE_NAME);
}

function getDefaultStore() {
  return {
    version: STORE_VERSION,
    lastSavedAt: null,
    projects: [],
  };
}

async function ensureDirExists(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

async function readJsonFile(filePath) {
  const raw = await fs.readFile(filePath, "utf-8");
  return JSON.parse(raw);
}

function sanitizeLoadedStore(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return getDefaultStore();
  }

  return {
    version:
      typeof candidate.version === "number" ? candidate.version : STORE_VERSION,
    lastSavedAt:
      typeof candidate.lastSavedAt === "string" ? candidate.lastSavedAt : null,
    projects: Array.isArray(candidate.projects) ? candidate.projects : [],
  };
}

function migrateStore(store) {
  const normalized = sanitizeLoadedStore(store);

  if (normalized.version < STORE_VERSION) {
    normalized.version = STORE_VERSION;
  }

  return normalized;
}

async function loadStoreFromDisk() {
  const storePath = getStorePath();
  await ensureDirExists(getUserDataDir());

  try {
    const parsed = await readJsonFile(storePath);
    return migrateStore(parsed);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      const initial = getDefaultStore();
      await saveStoreToDisk(initial);
      return initial;
    }
    throw error;
  }
}

async function saveStoreToDisk(store) {
  const storePath = getStorePath();
  await ensureDirExists(getUserDataDir());

  const normalized = migrateStore({
    ...store,
    version: STORE_VERSION,
    lastSavedAt: new Date().toISOString(),
  });

  await fs.writeFile(storePath, JSON.stringify(normalized, null, 2), "utf-8");
  return normalized;
}

async function exportBackupToUserLocation(store) {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");

  const defaultPath = path.join(
    app.getPath("documents"),
    `${BACKUP_FILE_PREFIX}-${stamp}.json`
  );

  const result = await dialog.showSaveDialog({
    title: "Export Projects Backup",
    defaultPath,
    filters: [{ name: "JSON Files", extensions: ["json"] }],
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  const normalized = migrateStore({
    ...store,
    version: STORE_VERSION,
    lastSavedAt: new Date().toISOString(),
  });

  await fs.writeFile(result.filePath, JSON.stringify(normalized, null, 2), "utf-8");

  return {
    canceled: false,
    filePath: result.filePath,
  };
}

async function importBackupFromUserLocation() {
  const result = await dialog.showOpenDialog({
    title: "Import Projects Backup",
    properties: ["openFile"],
    filters: [{ name: "JSON Files", extensions: ["json"] }],
  });

  if (result.canceled || !result.filePaths?.length) {
    return { canceled: true };
  }

  const imported = await readJsonFile(result.filePaths[0]);
  const migrated = migrateStore(imported);
  const saved = await saveStoreToDisk(migrated);

  return {
    canceled: false,
    filePath: result.filePaths[0],
    store: saved,
  };
}

function sendUpdateStatus(payload) {
  if (!mainWindow) return;
  mainWindow.webContents.send("updater:status", payload);
}

function setupAutoUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("checking-for-update", () => {
    sendUpdateStatus({
      type: "checking",
      message: "Checking for updates...",
    });
  });

  autoUpdater.on("update-available", (info) => {
    sendUpdateStatus({
      type: "available",
      message: `Update ${info.version} found. Downloading automatically...`,
      version: info.version,
    });
  });

  autoUpdater.on("update-not-available", (info) => {
    sendUpdateStatus({
      type: "not-available",
      message: `App is up to date on version ${info.version || app.getVersion()}.`,
      version: info.version || app.getVersion(),
    });
  });

  autoUpdater.on("download-progress", (progress) => {
    sendUpdateStatus({
      type: "downloading",
      message: `Downloading update... ${Math.round(progress.percent || 0)}%`,
      progress: Math.round(progress.percent || 0),
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    updateReadyToInstall = true;
    sendUpdateStatus({
      type: "downloaded",
      message: `Update ${info.version} downloaded. Restart to install.`,
      version: info.version,
    });
  });

  autoUpdater.on("error", (error) => {
    sendUpdateStatus({
      type: "error",
      message: error?.message || "Automatic update failed.",
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 700,
    autoHideMenuBar: true,
    backgroundColor: "#0b1020",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "dist", "index.html"));

  mainWindow.webContents.on("did-finish-load", () => {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch((error) => {
        sendUpdateStatus({
          type: "error",
          message: error?.message || "Automatic update check failed.",
        });
      });
    }, 1500);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

ipcMain.handle("app:get-meta", async () => {
  return {
    version: app.getVersion(),
    dataFilePath: getStorePath(),
    storeVersion: STORE_VERSION,
  };
});

ipcMain.handle("store:load", async () => {
  return loadStoreFromDisk();
});

ipcMain.handle("store:save", async (_event, store) => {
  return saveStoreToDisk(store);
});

ipcMain.handle("store:export-backup", async (_event, store) => {
  return exportBackupToUserLocation(store);
});

ipcMain.handle("store:import-backup", async () => {
  return importBackupFromUserLocation();
});

ipcMain.handle("updates:check", async () => {
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error?.message || "Update check failed." };
  }
});

ipcMain.handle("updates:install", async () => {
  if (!updateReadyToInstall) {
    return {
      ok: false,
      message: "No downloaded update is ready to install yet.",
    };
  }

  autoUpdater.quitAndInstall();
  return { ok: true };
});

app.whenReady().then(() => {
  setupAutoUpdater();
  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
