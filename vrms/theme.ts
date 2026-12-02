import type { StatusGroup } from './logic/moves';

// VRMS design.md tokens (light theme, welinc-web-vrms/src/index.css) for the Repairs tab
export const colors = {
  background: '#f3f5f9',
  foreground: '#0f172a',
  card: '#ffffff',
  primary: '#1a1f6e',
  primaryForeground: '#ffffff',
  secondary: '#f1f5f9',
  highlight: '#e8b800',
  highlightSoft: 'rgba(232, 184, 0, 0.25)',
  highlightForeground: '#0f1445',
  mutedForeground: '#5b6779',
  mutedStrong: '#475569',
  border: '#e2e8f0',
  input: '#64748b',
  destructive: '#b42318',
  destructiveForeground: '#ffffff',
};

export const statusColors: Record<StatusGroup, { bg: string; fg: string }> = {
  waiting: { bg: '#fef3c7', fg: '#92400e' },
  working: { bg: '#e8e9f1', fg: '#1a1f6e' },
  signOff: { bg: '#ede9fe', fg: '#5b21b6' },
  finished: { bg: '#d1fae5', fg: '#065f46' },
  stopped: { bg: '#f1f5f9', fg: '#475569' },
};

export const MONO = 'monospace';
