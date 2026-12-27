import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Android draws a pageSheet modal full screen, under the status bar; iOS does not. */
export function useSheetTopInset(): number {
  const { top } = useSafeAreaInsets();
  return Platform.OS === 'android' ? top : 0;
}
