import { createContext, useContext } from 'react';
import type { License } from './license';
import type { Command } from './types';

// 0.8.0: the cached tariff and the waiting changes, provided once in App.tsx, so screens deep in the tree (Excel
// buttons, application size) read them without threading props through every parent.
export type LicenseState = { license: License | null; outbox: Command[] };
export const LicenseContext = createContext<LicenseState>({ license: null, outbox: [] });
export function useLicense(): LicenseState { return useContext(LicenseContext); }
