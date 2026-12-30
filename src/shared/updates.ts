// Defines the update status exposed to the trusted desktop window.
export type ReleaseChange = { version: string; notes: string };

export type UpdateState = {
  phase: 'disabled' | 'idle' | 'checking' | 'downloading' | 'ready' | 'installing' | 'error';
  currentVersion: string;
  version?: string;
  required?: boolean;
  progress?: number;
  changes?: ReleaseChange[];
  message?: string;
};
