/// <reference types="vite/client" />

declare module "@capacitor/filesystem";
declare module "@capacitor-community/file-opener";

interface Window {
  kodkopru?: {
    saveFile?: (
      fileName: string,
      base64: string,
    ) => Promise<{ path: string }>;
    openPath?: (path: string) => Promise<void>;
    showInFolder?: (path: string) => Promise<void>;
  };
}
