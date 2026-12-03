import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ai.linkly.upright',
  appName: 'Upright',
  webDir: 'dist',
  // The packaged page is served from https://localhost, so getUserMedia keeps its
  // secure-context guarantees just like the web build.
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#fffbf9',
    allowMixedContent: false,
  },
};

export default config;
