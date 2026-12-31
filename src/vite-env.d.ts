/// <reference types="vite/client" />

interface ThyratronDesktopBridge {
  isElectron: boolean;
  platform: string;
  openFolderDialog: () => Promise<string | null>;
  openExternal: (url: string) => Promise<void>;
  /** Missing in apps installed from an older DMG. */
  checkForUpdates?: () => Promise<void>;
  relaunchApp: () => Promise<void>;
}

declare global {
  interface Window {
    thyratronDesktop?: ThyratronDesktopBridge;
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  }

  interface SpeechRecognitionInstance {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onerror: ((ev: { error: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  }
}

declare namespace JSX {
  interface IntrinsicElements {
    webview: React.DetailedHTMLProps<
      React.HTMLAttributes<HTMLElement> & {
        src?: string;
        partition?: string;
        allowpopups?: string;
      },
      HTMLElement
    >;
  }
}

export {};
