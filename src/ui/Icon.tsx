import React from 'react';
import { StyleProp, Text, View, ViewStyle } from 'react-native';

// Line icons drawn with plain Views (no icon font / native dependency).
// All glyphs sit on a 24×24 grid with a 2 dp stroke. They are decorative:
// the surrounding control must carry the text or accessibilityLabel.
export type IconName = 'today' | 'athletes' | 'payments' | 'events' | 'more' | 'back' | 'chevron' | 'check' | 'plus' | 'send' | 'warning' | 'report' | 'settings' | 'palette' | 'user' | 'staff' | 'list' | 'refresh';

type Props = { name: IconName; color: string; size?: number; style?: StyleProp<ViewStyle> };

export function Icon({ name, color, size = 24, style }: Props) {
  const scale = size / 24;
  return <View accessible={false} importantForAccessibility="no-hide-descendants" style={[{ width: size, height: size }, style]}>
    <View style={{ width: 24, height: 24, transform: [{ scale }], marginLeft: (size - 24) / 2, marginTop: (size - 24) / 2 }}>{glyph(name, color)}</View>
  </View>;
}

const w = 2;
const abs = (top: number, left: number, width: number, height: number, extra: ViewStyle = {}): ViewStyle => ({ position: 'absolute', top, left, width, height, ...extra });

/** «settings» glyph: three slider lines (x 2…22) with a 7 dp knob; each line is drawn left and right of its knob. */
const sliderRows = [[5, 15], [11, 6], [17, 12]].map(([top, knob]) => ({
  top, knob,
  segments: ([[2, knob - 2], [knob + 7, 22 - knob - 7]] as Array<[number, number]>).filter(([, width]) => width > 0),
}));

function person(c: string, x: number, headSize = 8, bodyWidth = 16) {
  return <>
    <View style={abs(2, x + (bodyWidth - headSize) / 2, headSize, headSize, { borderWidth: w, borderColor: c, borderRadius: headSize / 2 })} />
    <View style={abs(13, x, bodyWidth, 9, { borderWidth: w, borderBottomWidth: 0, borderColor: c, borderTopLeftRadius: bodyWidth / 2, borderTopRightRadius: bodyWidth / 2 })} />
    <View style={abs(20, x, bodyWidth, w, { backgroundColor: c })} />
  </>;
}

function glyph(name: IconName, c: string): React.ReactNode {
  switch (name) {
    case 'today': return <>
      <View style={abs(4, 2, 20, 18, { borderWidth: w, borderColor: c, borderRadius: 4 })} />
      <View style={abs(4, 2, 20, 6, { backgroundColor: c, borderTopLeftRadius: 4, borderTopRightRadius: 4 })} />
      <View style={abs(1, 6, w, 5, { backgroundColor: c, borderRadius: 1 })} />
      <View style={abs(1, 16, w, 5, { backgroundColor: c, borderRadius: 1 })} />
      <View style={abs(12, 13, 5, 5, { backgroundColor: c, borderRadius: 1 })} />
    </>;
    case 'athletes': return <>{person(c, 4)}</>;
    case 'user': return <>{person(c, 4)}</>;
    case 'staff': return <>
      <View style={abs(3, 3, 7, 7, { borderWidth: w, borderColor: c, borderRadius: 4 })} />
      <View style={abs(12, 0, 13, 8, { borderWidth: w, borderBottomWidth: 0, borderColor: c, borderTopLeftRadius: 7, borderTopRightRadius: 7 })} />
      <View style={abs(3, 14, 7, 7, { borderWidth: w, borderColor: c, borderRadius: 4 })} />
      <View style={abs(12, 11, 13, 8, { borderWidth: w, borderBottomWidth: 0, borderColor: c, borderTopLeftRadius: 7, borderTopRightRadius: 7 })} />
      <View style={abs(19, 0, 24, w, { backgroundColor: c })} />
    </>;
    case 'payments': return <>
      <View style={abs(5, 2, 20, 15, { borderWidth: w, borderColor: c, borderRadius: 3 })} />
      <View style={abs(9, 2, 20, 3, { backgroundColor: c })} />
      <View style={abs(14, 5, 6, w, { backgroundColor: c })} />
    </>;
    case 'events': return <>
      <View style={abs(3, 6, 12, 10, { borderWidth: w, borderColor: c, borderBottomLeftRadius: 6, borderBottomRightRadius: 6 })} />
      <View style={abs(5, 2, 5, 6, { borderWidth: w, borderRightWidth: 0, borderColor: c, borderTopLeftRadius: 3, borderBottomLeftRadius: 3 })} />
      <View style={abs(5, 17, 5, 6, { borderWidth: w, borderLeftWidth: 0, borderColor: c, borderTopRightRadius: 3, borderBottomRightRadius: 3 })} />
      <View style={abs(15, 11, w, 4, { backgroundColor: c })} />
      <View style={abs(19, 7, 10, 3, { backgroundColor: c, borderRadius: 1 })} />
    </>;
    case 'more': return <>
      {[[3, 3], [3, 13], [13, 3], [13, 13]].map(([top, left]) => <View key={`${top}:${left}`} style={abs(top, left, 8, 8, { borderWidth: w, borderColor: c, borderRadius: 2 })} />)}
    </>;
    case 'list': return <>
      {[5, 11, 17].map(top => <React.Fragment key={top}><View style={abs(top, 3, 3, 3, { backgroundColor: c, borderRadius: 1 })} /><View style={abs(top + .5, 8, 13, w, { backgroundColor: c })} /></React.Fragment>)}
    </>;
    case 'chevron': return <View style={abs(7, 5, 10, 10, { borderTopWidth: w, borderRightWidth: w, borderColor: c, transform: [{ rotate: '45deg' }] })} />;
    case 'back': return <>
      <View style={abs(7, 6, 10, 10, { borderBottomWidth: w, borderLeftWidth: w, borderColor: c, transform: [{ rotate: '45deg' }] })} />
      <View style={abs(11, 6, 15, w, { backgroundColor: c })} />
    </>;
    case 'check': return <View style={abs(3, 8, 8, 14, { borderBottomWidth: 3, borderRightWidth: 3, borderColor: c, transform: [{ rotate: '45deg' }] })} />;
    case 'plus': return <>
      <View style={abs(11, 4, 16, w, { backgroundColor: c })} />
      <View style={abs(4, 11, w, 16, { backgroundColor: c })} />
    </>;
    case 'send': return <>
      <View style={abs(4, 7, 10, 10, { borderTopWidth: w, borderLeftWidth: w, borderColor: c, transform: [{ rotate: '45deg' }] })} />
      <View style={abs(4, 11, w, 13, { backgroundColor: c })} />
      <View style={abs(20, 3, 18, w, { backgroundColor: c })} />
    </>;
    case 'refresh': return <>
      <View style={abs(3, 3, 18, 18, { borderWidth: w, borderColor: c, borderRadius: 9, borderTopColor: 'transparent' })} />
      <View style={abs(2, 14, 7, 7, { borderTopWidth: w, borderRightWidth: w, borderColor: c, transform: [{ rotate: '20deg' }] })} />
    </>;
    case 'warning': return <>
      <View style={abs(2, 2, 20, 20, { borderWidth: w, borderColor: c, borderRadius: 10 })} />
      <View style={abs(6, 11, w, 7, { backgroundColor: c, borderRadius: 1 })} />
      <View style={abs(15, 11, w, w, { backgroundColor: c, borderRadius: 1 })} />
    </>;
    case 'report': return <>
      <View style={abs(2, 4, 16, 20, { borderWidth: w, borderColor: c, borderRadius: 3 })} />
      <View style={abs(13, 8, w, 5, { backgroundColor: c })} />
      <View style={abs(10, 11, w, 8, { backgroundColor: c })} />
      <View style={abs(7, 14, w, 11, { backgroundColor: c })} />
    </>;
    case 'settings': return <>
      {/* The slider line stops at the hollow knob instead of running under a filled one: no fill colour, so it reads on light and dark tiles. */}
      {sliderRows.map(row => <React.Fragment key={row.top}>
        {row.segments.map(([left, width]) => <View key={left} style={abs(row.top, left, width, w, { backgroundColor: c })} />)}
        <View style={abs(row.top - 3, row.knob, 7, 8, { borderWidth: w, borderColor: c, borderRadius: 3 })} />
      </React.Fragment>)}
    </>;
    case 'palette': return <>
      <View style={abs(2, 2, 20, 20, { borderWidth: w, borderColor: c, borderRadius: 10 })} />
      <View style={abs(7, 7, 4, 4, { backgroundColor: c, borderRadius: 2 })} />
      <View style={abs(7, 13, 4, 4, { backgroundColor: c, borderRadius: 2 })} />
      <View style={abs(13, 7, 4, 4, { backgroundColor: c, borderRadius: 2 })} />
    </>;
    default: return <Text style={{ color: c }}>•</Text>;
  }
}
