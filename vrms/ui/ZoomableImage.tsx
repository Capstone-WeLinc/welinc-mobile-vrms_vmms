import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

// VRMS spec 0035 child 0002, AC-15 (board Phone-R10-Other): one photo in the viewer, centred,
// with pinch to zoom, double tap to zoom in and out at the tapped point, and a single tap the
// viewer uses to show or hide its controls (Google Photos' pattern). While zoomed, a drag pans the
// photo and the viewer's swipe between photos is switched off.

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;

type Props = {
  uri: string;
  width: number;
  height: number;
  label: string;
  /** False when another photo is on screen: this one goes back to its full view. */
  active: boolean;
  onTap: () => void;
  onZoomChange: (zoomed: boolean) => void;
};

/** Keeps the picture's edge inside the frame: at scale s it may move (s - 1) / 2 of its size. */
function clamp(value: number, scale: number, size: number): number {
  'worklet';
  const max = (size * (scale - 1)) / 2;
  return Math.min(max, Math.max(-max, value));
}

export function ZoomableImage({ uri, width, height, label, active, onTap, onZoomChange }: Props) {
  const [zoomed, setZoomed] = useState(false);
  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const pinching = useSharedValue(false);
  const pointers = useSharedValue(0);

  const report = (next: boolean) => {
    setZoomed(next);
    onZoomChange(next);
  };

  // Another photo is showing: this one opens at its full view next time
  useEffect(() => {
    if (active) return;
    scale.set(1);
    x.set(0);
    y.set(0);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setZoomed(false);
  }, [active, scale, x, y]);

  const pinch = Gesture.Pinch()
    .onStart(() => {
      pinching.set(true);
      startScale.set(scale.get());
      startX.set(x.get());
      startY.set(y.get());
    })
    .onUpdate((event) => {
      const next = Math.min(MAX_SCALE, Math.max(1, startScale.get() * event.scale));
      // The point under the fingers stays under them: x' = f(1 - k) + k x
      const k = next / startScale.get();
      const fx = event.focalX - width / 2;
      const fy = event.focalY - height / 2;
      x.set(clamp(fx * (1 - k) + k * startX.get(), next, width));
      y.set(clamp(fy * (1 - k) + k * startY.get(), next, height));
      scale.set(next);
    })
    .onFinalize(() => {
      pinching.set(false);
    })
    .onEnd(() => {
      if (scale.get() < 1.05) {
        scale.set(withTiming(1));
        x.set(withTiming(0));
        y.set(withTiming(0));
        runOnJS(report)(false);
      } else {
        runOnJS(report)(true);
      }
    });

  // Only while zoomed, so an unzoomed swipe still turns the page. It moves by each frame's change
  // from where the photo is now: a pinch moves it too, so a total from the drag's start jumped back.
  // The pinch owns the photo while two fingers are down, and the frame where a finger is lifted
  // or added is skipped (the touch centre jumps there).
  const pan = Gesture.Pan()
    .enabled(zoomed)
    .averageTouches(true)
    .onStart((event) => {
      pointers.set(event.numberOfPointers);
    })
    .onChange((event) => {
      const changed = event.numberOfPointers !== pointers.get();
      pointers.set(event.numberOfPointers);
      if (changed || pinching.get()) return;
      x.set(clamp(x.get() + event.changeX, scale.get(), width));
      y.set(clamp(y.get() + event.changeY, scale.get(), height));
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(250)
    .onEnd((event, success) => {
      if (!success) return;
      if (scale.get() > 1) {
        scale.set(withTiming(1));
        x.set(withTiming(0));
        y.set(withTiming(0));
        runOnJS(report)(false);
        return;
      }
      const fx = event.x - width / 2;
      const fy = event.y - height / 2;
      scale.set(withTiming(DOUBLE_TAP_SCALE));
      x.set(withTiming(clamp(fx * (1 - DOUBLE_TAP_SCALE), DOUBLE_TAP_SCALE, width)));
      y.set(withTiming(clamp(fy * (1 - DOUBLE_TAP_SCALE), DOUBLE_TAP_SCALE, height)));
      runOnJS(report)(true);
    });

  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .onEnd((_event, success) => {
      if (success) runOnJS(onTap)();
    });

  const gesture = Gesture.Simultaneous(Gesture.Simultaneous(pinch, pan), Gesture.Exclusive(doubleTap, singleTap));

  const picture = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.frame, { width, height }]} collapsable={false}>
        <Animated.Image source={{ uri }} style={[{ width, height }, picture]} resizeMode="contain" accessibilityLabel={label} />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  frame: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
