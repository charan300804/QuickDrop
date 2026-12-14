import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.quickdrop.app',
  appName: 'QuickDrop',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_quickdrop',
      iconColor: '#4F46E5',
    },
  },
};

export default config;
