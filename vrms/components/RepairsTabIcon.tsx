import Svg, { Path } from 'react-native-svg';

/** The Repairs tab: a wrench, in the shell's gold and white like VMMS's own tab icons. */
export function RepairsTabIcon({ active }: { active: boolean }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path
        d="M14.7 6.3a4 4 0 0 0-5.2 5.2l-5.3 5.3a1.4 1.4 0 0 0 2 2l5.3-5.3a4 4 0 0 0 5.2-5.2l-2.4 2.4-2-.6-.6-2 2.4-2.4Z"
        stroke={active ? '#ffffff' : '#D4A93F'}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </Svg>
  );
}
