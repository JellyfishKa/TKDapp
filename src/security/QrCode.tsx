import React, { useMemo } from 'react';
import { View } from 'react-native';
import { qrMatrix } from './qrMatrix';

/** QR code drawn with Views (no network, no image decoding); a 4-module white margin as scanners expect. */
export function QrCode({ value, size = 220, testID }: { value: string; size?: number; testID?: string }) {
  const matrix = useMemo(() => qrMatrix(value), [value]);
  const cell = Math.max(2, Math.floor(size / (matrix.length + 8)));
  return <View testID={testID} accessibilityRole="image" accessibilityLabel="QR-код для приложения-аутентификатора"
    style={{ alignSelf: 'center', backgroundColor: '#FFFFFF', padding: cell * 4 }}>
    {matrix.map((row, r) => <View key={r} style={{ flexDirection: 'row' }}>
      {row.map((dark, c) => <View key={c} style={{ width: cell, height: cell, backgroundColor: dark ? '#000000' : '#FFFFFF' }} />)}
    </View>)}
  </View>;
}
