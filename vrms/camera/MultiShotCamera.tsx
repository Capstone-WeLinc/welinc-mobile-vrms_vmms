import { lazy, Suspense } from 'react';
import { ActivityIndicator, Modal, StyleSheet, View } from 'react-native';

import type { Shot } from './CameraScreen';
import { hasInAppCamera } from './support';

export type { Shot } from './CameraScreen';

// F-3: the multi shot camera, opened by Take photo. The screen that imports expo-camera is loaded
// on first open, and only when the native module is in the APK (camera/support).
const CameraScreen = lazy(() => import('./CameraScreen'));

export type CaptureProps = {
  visible: boolean;
  /** "Before" or "After": the group every shot of this session goes to. */
  groupLabel: string;
  onShot: (shot: Shot) => Promise<void>;
  onClose: () => void;
};

export function MultiShotCamera(props: CaptureProps) {
  if (!props.visible || !hasInAppCamera()) return null;
  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={props.onClose}>
      <Suspense
        fallback={
          <View style={styles.loading}>
            <ActivityIndicator color="#ffffff" />
          </View>
        }
      >
        <CameraScreen {...props} />
      </Suspense>
    </Modal>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
});
