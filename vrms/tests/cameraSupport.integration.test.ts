import { cameraModulePresent } from '../camera/support';

// F-3: build 5 has no expo-camera native module; the Take photo button must keep the one photo
// flow there instead of crashing on import.
describe('cameraModulePresent', () => {
  it('is false without the native module (an APK built before expo-camera)', () => {
    expect(cameraModulePresent(() => null)).toBe(false);
  });

  it('is true with it, and false if the lookup itself throws', () => {
    expect(cameraModulePresent((name) => (name === 'ExpoCamera' ? {} : null))).toBe(true);
    expect(
      cameraModulePresent(() => {
        throw new Error('no expo');
      }),
    ).toBe(false);
  });
});
