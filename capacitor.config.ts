import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.brightcreators.valuable',
  appName: 'Valuable',
  webDir: 'dist',
  // The WebView is black from the first frame on: with the native splash gone
  // there must be no white flash before the app's own launch splash paints.
  backgroundColor: '#000000',
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#090b0a',
    },
    // The system splash shows the same logo as the app's own splash (see
    // android/app/src/main/res/values/styles.xml) and is held on screen until
    // index.html has painted the app splash on that exact logo position; the
    // page then calls SplashScreen.hide(). launchShowDuration must be > 0 or
    // the plugin never installs the splash, and launchAutoHide must stay false
    // or the system splash would vanish before the WebView has painted.
    SplashScreen: {
      launchShowDuration: 1,
      launchAutoHide: false,
      launchFadeOutDuration: 200,
      backgroundColor: '#000000',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
    },
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
      hidden: false,
    },
    // Native Google sign-in is Android-only; the other providers stay off so
    // the Facebook/Apple/Twitter SDKs (and their permissions) never ship.
    SocialLogin: {
      providers: {
        google: true,
        facebook: false,
        apple: false,
        twitter: false,
      },
    },
  },
};

export default config;
