import React, { useEffect, useState } from 'react';
import { Modal, Text, View } from 'react-native';
import { currentTapPrompt, dismissTapPrompt, pressTapPrompt, subscribeTapPrompt } from '../platform/tapPrompt';
import { Button } from './Button';
import { radius, space, type } from './tokens';
import { makeStyles } from './UiTheme';

/** Web: the one-button prompt of platform/tapPrompt.ts («Сохранить файл», «Открыть письмо»). Rendered only on web. */
export function TapPrompt() {
  const s = useStyles();
  const [prompt, setPrompt] = useState(currentTapPrompt());
  useEffect(() => subscribeTapPrompt(() => setPrompt(currentTapPrompt())), []);
  if (!prompt) return null;
  return <Modal visible transparent animationType="fade" onRequestClose={dismissTapPrompt}>
    <View style={s.backdrop}>
      <View style={s.card} accessibilityViewIsModal>
        <Text accessibilityRole="header" style={s.title}>{prompt.title}</Text>
        {prompt.detail ? <Text style={s.detail}>{prompt.detail}</Text> : null}
        <Button testID="tap-prompt-action" title={prompt.action} large onPress={pressTapPrompt} />
        <Button testID="tap-prompt-close" title="Закрыть" kind="quiet" onPress={dismissTapPrompt} />
      </View>
    </View>
  </Modal>;
}

const useStyles = makeStyles(({ colors }) => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(21, 41, 59, 0.45)', alignItems: 'center', justifyContent: 'center', padding: space.l },
  card: { width: '100%', maxWidth: 440, backgroundColor: colors.card, borderRadius: radius.l, padding: space.xl, gap: space.s },
  title: { color: colors.ink, fontSize: type.title, fontWeight: '800' },
  detail: { color: colors.muted, fontSize: type.body, lineHeight: 22, marginBottom: space.s },
}));
