import React from 'react';
import { describe, expect, it, vi } from 'vitest';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text' }));

import { Icon } from './Icon';
type IconName = Parameters<typeof Icon>[0]['name'];

const names: IconName[] = ['today', 'athletes', 'payments', 'events', 'more', 'back', 'chevron', 'check', 'plus', 'send', 'warning', 'report', 'settings', 'palette', 'user', 'staff', 'list', 'refresh'];
const colourKeys = ['color', 'backgroundColor', 'borderColor', 'borderTopColor', 'borderBottomColor', 'borderLeftColor', 'borderRightColor'];

/** Every colour any View/Text of the drawn icon uses. */
function coloursOf(node: React.ReactNode, found: string[] = []): string[] {
  if (Array.isArray(node)) { node.forEach(child => coloursOf(child, found)); return found; }
  if (!React.isValidElement(node)) return found;
  const props = node.props as { style?: unknown; children?: React.ReactNode };
  for (const style of [props.style].flat(Infinity)) {
    if (style && typeof style === 'object') for (const key of colourKeys) { const value = (style as Record<string, unknown>)[key]; if (typeof value === 'string') found.push(value); }
  }
  return coloursOf(props.children, found);
}

describe('Icon (light and dark theme)', () => {
  for (const name of names) {
    it(`«${name}» is drawn only in the colour it is given (no fill that stays white on a dark card)`, () => {
      const colours = coloursOf(Icon({ name, color: '#ABCDEF' })).filter(colour => colour !== 'transparent');
      expect(colours.length).toBeGreaterThan(0);
      expect(new Set(colours)).toEqual(new Set(['#ABCDEF']));
    });
  }
});
