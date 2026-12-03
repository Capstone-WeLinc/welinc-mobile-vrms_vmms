import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { forwardRef, useCallback, useImperativeHandle, useRef, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ui } from './tokens';

// VRMS spec 0035 child 0002, AC-5: every sheet is a native bottom sheet: drag to close, back
// closes it, the keyboard pushes it up. One wrapper so every Repairs sheet behaves the same.

export type SheetHandle = { open: () => void; close: () => void };

type Props = {
  title?: string;
  children: ReactNode;
  /** A fixed height ('80%' for the known fix); content height when left out. */
  snap?: string;
  onClosed?: () => void;
  /** Runs as the sheet is asked to open (load its lists here). */
  onOpened?: () => void;
  footer?: ReactNode;
};

export const Sheet = forwardRef<SheetHandle, Props>(function Sheet({ title, children, snap, onClosed, onOpened, footer }, ref) {
  const modal = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();
  useImperativeHandle(ref, () => ({
    open: () => {
      onOpened?.();
      modal.current?.present();
    },
    close: () => modal.current?.dismiss(),
  }));
  const backdrop = useCallback(
    (props: BottomSheetBackdropProps) => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />,
    [],
  );
  return (
    <BottomSheetModal
      ref={modal}
      snapPoints={snap ? [snap] : undefined}
      enableDynamicSizing={!snap}
      backdropComponent={backdrop}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      enablePanDownToClose
      onDismiss={onClosed}
      handleIndicatorStyle={styles.handle}
      backgroundStyle={styles.background}
    >
      <BottomSheetScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 16 }]} keyboardShouldPersistTaps="handled">
        {title ? (
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
        ) : null}
        {children}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});

const styles = StyleSheet.create({
  handle: { backgroundColor: '#c3c9d6', width: 40 },
  background: { backgroundColor: ui.card, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  body: { paddingHorizontal: 20, paddingTop: 4, gap: 12 },
  title: { fontSize: 20, fontWeight: '700', color: ui.ink, letterSpacing: -0.2, marginBottom: 4 },
  footer: { marginTop: 8, gap: 10 },
});
