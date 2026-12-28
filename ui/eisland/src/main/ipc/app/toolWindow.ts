import { BrowserWindow, type WebContents } from 'electron';

/** Dialogs belong to the island even when a different program still has keyboard focus. */
export function toolWindow(sender: WebContents): BrowserWindow | null {
  const owner = BrowserWindow.fromWebContents(sender);
  if (owner) return owner;
  const island = BrowserWindow.getAllWindows?.().find(win =>
    !win.isDestroyed() && win.contentView?.children.some(child =>
      'webContents' in child && child.webContents === sender));
  return island ?? BrowserWindow.getFocusedWindow();
}
