import type { RoundTableApi } from '@shared/ipc';

declare global {
  interface Window {
    roundtable: RoundTableApi;
  }
}

export {};
