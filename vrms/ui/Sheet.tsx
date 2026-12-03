import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, type ReactNode } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ui } from './tokens';

// VRMS spec 0035 child 0002, AC-5: every sheet is a native bottom sheet: drag to close, back
// closes it, the keyboard pushes it up. One wrapper so every Repairs sheet behaves the same.
// Under edge to edge the Android window never resizes, so the sheet keeps the default
// adjustPan input mode and moves itself (keyboardBehavior "interactive"); fields inside a sheet
// use SheetInput so the sheet knows which one has focus.

/** Every sheet's text field: the library's input, so the keyboard lifts the sheet to it. */
export const SheetInput = BottomSheetTextInput;

/** Open sheets, newest last: Android back closes the top one before the screen goes back. */
const openSheets: (() => void)[] = [];

export function closeTopSheet(): boolean {
  const close = openSheets[openSheets.length - 1];
  if (!close) return false;
  close();
  return true;
}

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
  const dismiss = useCallback(() => modal.current?.dismiss(), []);
  const isOpen = useRef(false);
  const setOpen = useCallback(
    (open: boolean) => {
      if (open === isOpen.current) return;
      isOpen.current = open;
      const at = openSheets.indexOf(dismiss);
      if (open && at < 0) openSheets.push(dismiss);
      if (!open && at >= 0) openSheets.splice(at, 1);
    },
    [dismiss],
  );
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => isOpen.current && openSheets[openSheets.length - 1] === dismiss && closeTopSheet());
    return () => {
      back.remove();
      setOpen(false);
    };
  }, [dismiss, setOpen]);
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
      enablePanDownToClose
      onChange={(index) => setOpen(index >= 0)}
      onDismiss={() => {
        setOpen(false);
        onClosed?.();
      }}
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
